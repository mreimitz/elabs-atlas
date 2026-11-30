import assert from "node:assert/strict";
import test from "node:test";
import {
  createMail,
  createNoMail,
  mailConfigFrom,
  mailOf,
  mailPort,
  canSendMail,
  senderFor,
  sendThroughMail,
} from "../../server/managed/mail.mjs";
import {
  smtpConfigFrom,
  smtpConnectionOptions,
  smtpOutcome,
} from "../../server/managed/mail-smtp.mjs";
import { loadManagedConfig } from "../../server/managed/config.mjs";
import {
  setActingPerson,
  withActingScope,
} from "../../server/managed/acting-person.mjs";
import {
  FOUR_IMAGES,
  RECIPIENT_ADDRESS,
  RECIPIENT_ID,
  capturedOutput,
  fiveMessages,
  mailConformance,
} from "./helpers/mail-conformance.mjs";
import { mimeParts, startSmtpReceiver } from "./helpers/smtp-receiver.mjs";

const SENDER_ID = "5a6b7c8d-9e0f-4a1b-8c2d-3e4f5a6b7c8d";
const SENDER_ADDRESS = "gail.admin@example.invalid";
const SMTP_PASSWORD = "receiver-secret-Pa55word";

// The directory's member lookup: the recipient and the sender have an address.
const memberDirectory = (extra = {}) => ({
  member: async (objectId) =>
    objectId === RECIPIENT_ID
      ? { status: "member", objectId, address: RECIPIENT_ADDRESS }
      : objectId === SENDER_ID
        ? { status: "member", objectId, mail: SENDER_ADDRESS }
        : { status: "unknown" },
  ...extra,
});

/** The Graph adapter over a directory that sends as the real one validates. */
function graphHarness() {
  const delivered = [];
  let attempts = 0,
    mode = "ok";
  const directory = memberDirectory({
    async sendMail({ objectId, subject, text, html, attachments, ...rest }) {
      // directory.mjs refuses text with html and any other key.
      if (text !== undefined || Object.keys(rest).length)
        throw new TypeError("Invalid mail request.");
      attempts += 1;
      if (mode === "refuse") return { status: "refused" };
      if (mode === "outage") return { status: "unavailable" };
      const person = await directory.member(objectId);
      delivered.push({
        to: [person.address],
        subject,
        html,
        text: null,
        images: attachments.map((a) => a.contentId),
      });
      return { status: "sent", address: person.address };
    },
    async sendBulkMail() {
      attempts += 1;
      return { status: "sent", addressed: 0, skipped: 0 };
    },
  });
  return {
    mail: createMail({ identityKind: "entra", directory }),
    from: { kind: "person", subjectId: "c7e8f9a0-1b2c-4d3e-8f4a-5b6c7d8e9f0a" },
    delivered: () => delivered,
    carriesText: false,
    refuse: () => (mode = "refuse"),
    outage: () => (mode = "outage"),
    attempts: () => attempts,
    logged: () => [],
  };
}

const decode = (part) => {
  const encoding = part.headers["content-transfer-encoding"]?.toLowerCase();
  if (encoding === "base64")
    return Buffer.from(part.body.replace(/\s+/g, ""), "base64").toString(
      "utf8",
    );
  if (encoding === "quoted-printable")
    return Buffer.from(
      part.body
        .replace(/=\r\n/g, "")
        .replace(/=([0-9A-F]{2})/gi, (_, hex) =>
          String.fromCharCode(parseInt(hex, 16)),
        ),
      "latin1",
    ).toString("utf8");
  return part.body;
};
// RFC 2047 encoded words (`=?UTF-8?Q?...?=` / `=?UTF-8?B?...?=`), as
// nodemailer writes a non-ASCII subject.
const headerText = (value = "") =>
  value
    .replace(/\?=\s+=\?/g, "?==?")
    .replace(/=\?UTF-8\?([QB])\?([^?]*)\?=/gi, (_, kind, body) =>
      kind.toUpperCase() === "B"
        ? Buffer.from(body, "base64").toString("utf8")
        : Buffer.from(
            body
              .replace(/_/g, " ")
              .replace(/=([0-9A-F]{2})/gi, (__, hex) =>
                String.fromCharCode(parseInt(hex, 16)),
              ),
            "latin1",
          ).toString("utf8"),
    );
const received = (message) => {
  const { headers, parts } = mimeParts(message.data);
  const type = (part) => part.headers["content-type"] ?? "";
  const html = parts.find((part) => type(part).startsWith("text/html"));
  const text = parts.find((part) => type(part).startsWith("text/plain"));
  return {
    to: message.to,
    subject: headerText(headers.subject),
    html: html ? decode(html).replace(/\r\n/g, "\n") : "",
    text: text ? decode(text).replace(/\r\n/g, "\n").replace(/\n$/, "") : null,
    images: parts
      .filter((part) => type(part).startsWith("image/png"))
      .filter((part) =>
        /^inline/.test(part.headers["content-disposition"] ?? ""),
      )
      .map((part) => part.headers["content-id"].replace(/^<|>$/g, "")),
    headers,
    auth: message.auth,
    from: message.from,
  };
};

/** The SMTP adapter against a local receiver on 127.0.0.1. */
async function smtpHarness(t, settings = {}) {
  const receiver = await startSmtpReceiver();
  t.after(() => receiver.close());
  const logged = [];
  const mail = createMail({
    config: {
      adapter: "smtp",
      smtp: Object.defineProperty(
        {
          host: "127.0.0.1",
          port: String(receiver.port),
          tls: "none",
          user: "atlas-relay",
          from: "atlas@example.invalid",
          ...settings,
        },
        "password",
        { value: SMTP_PASSWORD },
      ),
    },
    identityKind: "development",
    directory: memberDirectory(),
    logger: (event) => logged.push(event),
  });
  let sessionsBefore = 0;
  return {
    receiver,
    mail,
    from: { kind: "system" },
    delivered: () =>
      receiver.messages.map((message) => {
        const got = received(message);
        // The receiver normalizes line ends; compare the HTML as sent.
        return { ...got, html: got.html };
      }),
    carriesText: true,
    refuse: () => {
      receiver.behaviour.rejectRecipient = true;
      receiver.behaviour.busy = false;
    },
    outage: () => {
      receiver.behaviour.busy = true;
    },
    attempts: () => receiver.sessions - sessionsBefore,
    resetAttempts: () => (sessionsBefore = receiver.sessions),
    logged: () => logged,
    secrets: [SMTP_PASSWORD],
  };
}

mailConformance({
  test,
  name: "graph-delegated",
  makeHarness: async () => graphHarness(),
});
mailConformance({
  test,
  name: "smtp",
  makeHarness: async (t) => {
    const h = await smtpHarness(t);
    // The capability check's ready() opens one session; count from here.
    const ready = h.mail.ready;
    return {
      ...h,
      mail: {
        ...h.mail,
        capabilities: h.mail.capabilities,
        send: h.mail.send,
        ready: async () => {
          const value = await ready();
          h.resetAttempts();
          return value;
        },
      },
    };
  },
});
mailConformance({
  test,
  name: "none",
  makeHarness: async () => ({
    mail: createMail({ config: { adapter: "none" }, identityKind: "entra" }),
    from: null,
    delivered: () => [],
    carriesText: false,
    refuse: () => {},
    outage: () => {},
    attempts: () => 0,
    logged: () => [],
  }),
});

test("smtp: each of the five messages arrives as HTML and plain text with the four inline images, from the system sender, signed in", async (t) => {
  const h = await smtpHarness(t);
  const messages = fiveMessages();
  for (const message of Object.values(messages)) {
    const outcome = await sendThroughMail(h.mail, {
      from: senderFor(h.mail, SENDER_ID),
      to: { objectId: RECIPIENT_ID },
      message,
    });
    assert.deepEqual(outcome, { status: "sent", address: RECIPIENT_ADDRESS });
  }
  assert.equal(h.receiver.messages.length, 5);
  for (const [index, message] of Object.values(messages).entries()) {
    const got = received(h.receiver.messages[index]);
    assert.equal(got.from, "atlas@example.invalid");
    assert.match(got.headers.from, /<atlas@example\.invalid>$/);
    assert.deepEqual(got.to, [RECIPIENT_ADDRESS]);
    assert.equal(got.subject, message.subject);
    assert.match(got.headers["content-type"], /^multipart\//);
    assert.ok(got.html.includes("<!doctype html>"));
    assert.ok(got.html.includes(message.html.slice(-400)));
    assert.ok(got.text.length > 100 && !/[<>]/.test(got.text.slice(0, 200)));
    assert.ok(got.text.includes("https://atlas.example.com"));
    assert.deepEqual(
      got.images.sort(),
      FOUR_IMAGES.map((i) => i.contentId).sort(),
    );
    assert.deepEqual(got.auth, {
      user: "atlas-relay",
      password: SMTP_PASSWORD,
    });
  }
});

test("smtp: an announcement goes To the acting administrator and BCC the members, each once, skipping who has no address", async (t) => {
  const h = await smtpHarness(t);
  const message = fiveMessages().announcement;
  const unknown = "9f8e7d6c-5b4a-4392-8170-6f5e4d3c2b1a";
  const outcome = await withActingScope(async () => {
    setActingPerson(SENDER_ID);
    return sendThroughMail(h.mail, {
      from: senderFor(h.mail, SENDER_ID),
      to: { sender: true },
      bcc: [RECIPIENT_ID, unknown, SENDER_ID],
      message,
    });
  });
  assert.deepEqual(outcome, { status: "sent", addressed: 1, skipped: 1 });
  const [got] = h.receiver.messages;
  assert.deepEqual(got.to, [SENDER_ADDRESS, RECIPIENT_ADDRESS]);
  // BCC stays in the envelope, never in a header.
  const { headers } = mimeParts(got.data);
  assert.equal(headers.bcc, undefined);
  assert.match(headers.to, /gail\.admin@example\.invalid/);
  assert.doesNotMatch(got.data.split("\r\n\r\n")[0], /eve\.recipient/);
  // Nobody with an address: nothing is sent; without an acting person neither.
  const empty = await withActingScope(async () => {
    setActingPerson(SENDER_ID);
    return sendThroughMail(h.mail, {
      from: { kind: "system" },
      to: { sender: true },
      bcc: [unknown],
      message,
    });
  });
  assert.deepEqual(empty, { status: "empty", skipped: 1 });
  assert.deepEqual(
    await sendThroughMail(h.mail, {
      from: { kind: "system" },
      to: { sender: true },
      bcc: [],
      message,
    }),
    { status: "unavailable" },
  );
  assert.equal(h.receiver.messages.length, 1);
});

test("smtp: refusals and failures map to the directory statuses the services act on", async (t) => {
  const h = await smtpHarness(t);
  const send = (objectId = RECIPIENT_ID) =>
    sendThroughMail(h.mail, {
      from: { kind: "system" },
      to: { objectId },
      message: fiveMessages().invitation,
    });
  assert.deepEqual(await send("9f8e7d6c-5b4a-4392-8170-6f5e4d3c2b1a"), {
    status: "unknown",
  });
  h.receiver.behaviour.rejectRecipient = true;
  assert.deepEqual(await send(), { status: "refused" });
  h.receiver.behaviour.rejectRecipient = false;
  h.receiver.behaviour.rejectData = true;
  assert.deepEqual(await send(), { status: "refused" });
  h.receiver.behaviour.rejectData = false;
  // The connection broke after the message was handed over: it may have left.
  h.receiver.behaviour.dropAfterData = true;
  assert.deepEqual(await send(), { status: "uncertain" });
  h.receiver.behaviour.dropAfterData = false;
  h.receiver.behaviour.busy = true;
  assert.deepEqual(await send(), { status: "unavailable" });
  assert.equal(await h.mail.ready(), false);
  assert.equal(h.receiver.messages.length, 0);
  // A sender is never a person here.
  await assert.rejects(
    h.mail.send({
      from: { kind: "person", subjectId: SENDER_ID },
      to: { objectId: RECIPIENT_ID },
      ...fiveMessages().invitation,
    }),
    { code: "mail-unavailable" },
  );
  assert.equal(
    smtpOutcome({ phase: "connect", responseCode: 550 }),
    "unavailable",
  );
  assert.equal(
    smtpOutcome({ phase: "send", responseCode: 451 }),
    "unavailable",
  );
  assert.equal(smtpOutcome({ phase: "send", code: "ETIMEDOUT" }), "uncertain");
});

test("graph-delegated keeps today's statuses and passes directory errors through unchanged", async () => {
  const consent = Object.assign(new Error("consent"), {
    code: "consent-required",
  });
  const outage = new Error("network");
  const answers = [
    { status: "sent", address: RECIPIENT_ADDRESS },
    { status: "no-address" },
    { status: "ineligible" },
    { status: "uncertain" },
    { status: "surprising" },
  ];
  const calls = [];
  const directory = {
    sendMail: async (args) => {
      calls.push(args);
      const next = answers.shift();
      if (next === undefined) throw calls.length === 6 ? consent : outage;
      return next;
    },
  };
  const mail = mailOf({ directory });
  assert.equal(mail.adapter, "graph-delegated");
  assert.equal(canSendMail(mail), true);
  assert.equal(canSendMail(mail, { bulk: true }), false);
  const send = () =>
    sendThroughMail(mail, {
      from: senderFor(mail, SENDER_ID),
      to: { objectId: RECIPIENT_ID },
      message: fiveMessages().invitation,
    });
  assert.deepEqual(await send(), {
    status: "sent",
    address: RECIPIENT_ADDRESS,
  });
  assert.deepEqual(await send(), { status: "no-address" });
  assert.deepEqual(await send(), { status: "ineligible" });
  assert.deepEqual(await send(), { status: "uncertain" });
  assert.deepEqual(await send(), { status: "invalid" });
  assert.equal(await send().catch((e) => e), consent);
  assert.equal(await send().catch((e) => e), outage);
  // Exactly today's Graph arguments: no text, no sender.
  assert.deepEqual(Object.keys(calls[0]).sort(), [
    "attachments",
    "html",
    "objectId",
    "subject",
  ]);
  assert.equal(calls[0].objectId, RECIPIENT_ID);
  // A directory that cannot send: nothing to offer.
  const silent = mailOf({ directory: { member: async () => null } });
  assert.equal(canSendMail(silent), false);
  assert.deepEqual(
    await sendThroughMail(silent, {
      from: senderFor(silent, SENDER_ID),
      to: { objectId: RECIPIENT_ID },
      message: fiveMessages().invitation,
    }),
    { status: "unavailable" },
  );
});

test("none: capabilities are false, every send is unavailable, ready is false", async () => {
  const mail = createMail({
    config: { adapter: "none" },
    identityKind: "entra",
  });
  assert.equal(mail.adapter, "none");
  assert.deepEqual(mail.capabilities, {
    sendAsPerson: false,
    sendAsSystem: false,
  });
  assert.equal(canSendMail(mail), false);
  assert.equal(await mail.ready(), false);
  assert.deepEqual(
    await sendThroughMail(mail, {
      from: senderFor(mail, SENDER_ID),
      to: { objectId: RECIPIENT_ID },
      message: fiveMessages().invitation,
    }),
    { status: "unavailable" },
  );
  assert.equal(createNoMail().capabilities.sendAsSystem, false);
});

test("adapter selection: unset follows the identity provider; a bad setting composes none (graph-delegated with Entra for a bad SMTP block) and logs only a reason", async () => {
  assert.deepEqual(mailConfigFrom(undefined, { identityKind: "entra" }), {
    status: "default",
    adapter: "graph-delegated",
  });
  assert.deepEqual(mailConfigFrom(undefined, { identityKind: "development" }), {
    status: "default",
    adapter: "none",
  });
  assert.equal(
    mailConfigFrom({ adapter: "" }, { identityKind: "entra" }).adapter,
    "graph-delegated",
  );
  assert.deepEqual(mailConfigFrom({ adapter: "sendgrid" }), {
    status: "invalid",
    adapter: "none",
    reason: "unknown-adapter",
  });
  assert.equal(
    mailConfigFrom({ adapter: "smtp" }).reason,
    "smtp-not-configured",
  );
  const logged = [];
  const output = await capturedOutput(async () => {
    const mail = createMail({
      config: {
        adapter: "smtp",
        smtp: Object.defineProperty(
          {
            host: "smtp.example.invalid",
            tls: "none",
            user: "relay",
            from: "atlas@example.invalid",
          },
          "password",
          { value: SMTP_PASSWORD },
        ),
      },
      identityKind: "entra",
      logger: (event) => logged.push(event),
    });
    // DG-403 B2: with Entra sign-in a bad SMTP block loses only the system
    // sender; every person keeps their own mailbox (graph-delegated).
    assert.equal(mail.adapter, "graph-delegated");
    assert.deepEqual(mail.capabilities, {
      sendAsPerson: false,
      sendAsSystem: false,
    });
    assert.equal(mail.personMailbox, true);
  });
  assert.deepEqual(logged, [
    { event: "mail-unavailable", reason: "smtp-credentials-without-tls" },
  ]);
  assert.ok(!output.includes(SMTP_PASSWORD));
  // graph-delegated plus usable SMTP settings: the person sends, the system can too.
  const both = createMail({
    config: {
      adapter: "graph-delegated",
      smtp: { host: "smtp.example.invalid", from: "atlas@example.invalid" },
    },
    identityKind: "entra",
    directory: { sendMail: async () => ({ status: "sent", address: "x" }) },
    smtpTransport: () => ({
      sendMail: async () => {},
      verify: async () => true,
    }),
  });
  assert.deepEqual(both.capabilities, {
    sendAsPerson: true,
    sendAsSystem: true,
  });
  assert.deepEqual(senderFor(both, SENDER_ID), {
    kind: "person",
    subjectId: SENDER_ID,
  });
});

test("smtp settings: validated, defaults by TLS mode, the password never enumerable", () => {
  const base = { host: "smtp.example.invalid", from: "atlas@example.invalid" };
  assert.deepEqual(
    { ...smtpConfigFrom(base) },
    {
      status: "configured",
      host: "smtp.example.invalid",
      port: 587,
      tls: "starttls",
      from: "atlas@example.invalid",
    },
  );
  assert.equal(smtpConfigFrom({ ...base, tls: "implicit" }).port, 465);
  assert.equal(smtpConfigFrom({ ...base, port: "2525" }).port, 2525);
  for (const [input, reason] of [
    [{ from: base.from }, "smtp-no-host"],
    [{ ...base, host: "bad host" }, "smtp-invalid-host"],
    [{ ...base, port: "70000" }, "smtp-invalid-port"],
    [{ ...base, tls: "maybe" }, "smtp-invalid-tls"],
    [{ host: base.host }, "smtp-no-sender"],
    [{ ...base, from: "Atlas <a@example.invalid>" }, "smtp-invalid-sender"],
    [
      { ...base, from: "a@example.invalid\r\nBcc: b@example.invalid" },
      "smtp-invalid-sender",
    ],
    [{ ...base, user: "relay" }, "smtp-partial-credentials"],
  ])
    assert.equal(smtpConfigFrom(input).reason, reason, JSON.stringify(input));
  const withCredentials = smtpConfigFrom(
    Object.defineProperty({ ...base, user: "relay" }, "password", {
      value: SMTP_PASSWORD,
      enumerable: true,
    }),
  );
  assert.equal(withCredentials.password, SMTP_PASSWORD);
  assert.ok(!JSON.stringify(withCredentials).includes(SMTP_PASSWORD));
  // Plain SMTP with credentials only on loopback.
  assert.equal(
    smtpConfigFrom({
      ...base,
      host: "127.0.0.1",
      tls: "none",
      user: "u",
      password: "p",
    }).status,
    "configured",
  );
});

test("config: ATLAS_MAIL and ATLAS_MAIL_SMTP_* reach services.mail; none set leaves it out; the password never serializes", () => {
  const unset = loadManagedConfig({});
  assert.equal(unset.services.mail, undefined);
  const config = loadManagedConfig({
    ATLAS_MAIL: "smtp",
    ATLAS_MAIL_SMTP_HOST: "smtp.example.invalid",
    ATLAS_MAIL_SMTP_PORT: "2525",
    ATLAS_MAIL_SMTP_TLS: "implicit",
    ATLAS_MAIL_SMTP_USER: "relay",
    ATLAS_MAIL_SMTP_PASSWORD: SMTP_PASSWORD,
    ATLAS_MAIL_SMTP_FROM: "atlas@example.invalid",
  });
  const { mail } = config.services;
  assert.deepEqual(
    { ...mail, smtp: { ...mail.smtp } },
    {
      adapter: "smtp",
      smtp: {
        host: "smtp.example.invalid",
        port: "2525",
        tls: "implicit",
        user: "relay",
        from: "atlas@example.invalid",
      },
    },
  );
  assert.equal(mail.smtp.password, SMTP_PASSWORD);
  assert.ok(!JSON.stringify(config.services).includes(SMTP_PASSWORD));
  assert.ok(!JSON.stringify(config).includes("relay"));
  assert.equal(mailConfigFrom(mail).smtp.port, 2525);
  assert.deepEqual(loadManagedConfig({ ATLAS_MAIL: "none" }).services.mail, {
    adapter: "none",
  });
});

test("config (owner 2026-11-30): an ATLAS_MAIL that names no adapter stops the server, naming the value; unset, blank and the three adapters start as before", () => {
  for (const value of ["sendgrid", "smpt", "Graph-Delegated", "none,smtp"])
    assert.throws(
      () => loadManagedConfig({ ATLAS_MAIL: value }),
      (error) =>
        error instanceof Error &&
        error.message.includes(`ATLAS_MAIL is set to "${value}"`) &&
        error.message.includes("graph-delegated, smtp or none"),
      value,
    );
  // A typo stops the server even beside SMTP settings that would be usable.
  assert.throws(
    () =>
      loadManagedConfig({
        ATLAS_MAIL: "smtps",
        ATLAS_MAIL_SMTP_HOST: "smtp.example.invalid",
        ATLAS_MAIL_SMTP_FROM: "atlas@example.invalid",
      }),
    /ATLAS_MAIL is set to "smtps"/,
  );
  assert.equal(loadManagedConfig({}).services.mail, undefined);
  for (const blank of ["", "   "])
    assert.equal(
      mailConfigFrom(loadManagedConfig({ ATLAS_MAIL: blank }).services.mail, {
        identityKind: "entra",
      }).adapter,
      "graph-delegated",
    );
  for (const adapter of ["graph-delegated", "smtp", "none", " none "])
    assert.equal(
      loadManagedConfig({ ATLAS_MAIL: adapter }).services.mail.adapter,
      adapter,
    );
});

test("mailPort routes on the sender kind and refuses a kind it has no adapter for", async () => {
  const sent = [];
  const system = {
    capabilities: { sendAsPerson: false, sendAsSystem: true },
    bulk: true,
    send: async (request) => (sent.push(request.from.kind), { accepted: true }),
    ready: async () => true,
  };
  const port = mailPort({ adapter: "smtp", system });
  const request = {
    to: { objectId: RECIPIENT_ID },
    ...fiveMessages().invitation,
  };
  assert.deepEqual(await port.send({ ...request, from: { kind: "system" } }), {
    accepted: true,
  });
  await assert.rejects(
    port.send({ ...request, from: { kind: "person", subjectId: SENDER_ID } }),
    { code: "mail-unavailable" },
  );
  assert.deepEqual(sent, ["system"]);
  assert.equal(await port.ready(), true);
});

// Owner decision 2026-11-21 (DG-403 fix round 1): a message a person
// triggers (all five) goes from that person's own mailbox with Entra
// sign-in, or not at all; only without Entra does it go from the system
// sender. The SMTP transport here records every message it is handed.
const SMTP_SETTINGS = Object.freeze({
  host: "smtp.example.invalid",
  from: "atlas@example.invalid",
});
function recordingSmtp() {
  const handed = [];
  return {
    handed,
    transport: () => ({
      sendMail: async (message) => {
        handed.push(message);
      },
      verify: async () => true,
    }),
  };
}
const invitationTo = (mail) => ({
  from: senderFor(mail, SENDER_ID),
  to: { objectId: RECIPIENT_ID },
  message: fiveMessages().invitation,
});

test("Entra plus SMTP settings: a message a person triggers goes through Graph as that person, never through SMTP", async () => {
  for (const adapter of ["graph-delegated", "smtp"]) {
    const smtp = recordingSmtp();
    const graph = [];
    const mail = createMail({
      config: { adapter, smtp: { ...SMTP_SETTINGS } },
      identityKind: "entra",
      directory: memberDirectory({
        sendMail: async (args) => {
          graph.push(args.objectId);
          return { status: "sent", address: RECIPIENT_ADDRESS };
        },
        sendBulkMail: async ({ bcc }) => {
          graph.push(...bcc);
          return { status: "sent", addressed: bcc.length, skipped: 0 };
        },
      }),
      smtpTransport: smtp.transport,
    });
    // The port carries both senders.
    assert.deepEqual(mail.capabilities, {
      sendAsPerson: true,
      sendAsSystem: true,
    });
    assert.deepEqual(senderFor(mail, SENDER_ID), {
      kind: "person",
      subjectId: SENDER_ID,
    });
    assert.equal(canSendMail(mail), true, adapter);
    assert.equal(canSendMail(mail, { bulk: true }), true, adapter);
    assert.deepEqual(await sendThroughMail(mail, invitationTo(mail)), {
      status: "sent",
      address: RECIPIENT_ADDRESS,
    });
    assert.deepEqual(
      await sendThroughMail(mail, {
        from: senderFor(mail, SENDER_ID),
        to: { sender: true },
        bcc: [RECIPIENT_ID],
        message: fiveMessages().announcement,
      }),
      { status: "sent", addressed: 1, skipped: 0 },
    );
    assert.deepEqual(graph, [RECIPIENT_ID, RECIPIENT_ID], adapter);
    assert.equal(smtp.handed.length, 0, adapter);
    // The system sender stays for messages nobody triggers.
    await sendThroughMail(mail, {
      from: { kind: "system" },
      to: { objectId: RECIPIENT_ID },
      message: fiveMessages().invitation,
    });
    assert.equal(smtp.handed.length, 1, adapter);
    assert.equal(graph.length, 2, adapter);
  }
});

test("Entra without delegated directory access plus SMTP: nothing goes through SMTP and the caller sees today's unavailable", async () => {
  for (const adapter of ["graph-delegated", "smtp"]) {
    const smtp = recordingSmtp();
    const mail = createMail({
      config: { adapter, smtp: { ...SMTP_SETTINGS } },
      identityKind: "entra",
      // No Graph token held: the directory has no sendMail or sendBulkMail.
      directory: memberDirectory(),
      smtpTransport: smtp.transport,
    });
    assert.deepEqual(mail.capabilities, {
      sendAsPerson: false,
      sendAsSystem: true,
    });
    // Every service checks this first: false is today's 503 or not-sent.
    assert.equal(canSendMail(mail), false, adapter);
    assert.equal(canSendMail(mail, { bulk: true }), false, adapter);
    assert.deepEqual(senderFor(mail, SENDER_ID), {
      kind: "person",
      subjectId: SENDER_ID,
    });
    assert.deepEqual(await sendThroughMail(mail, invitationTo(mail)), {
      status: "unavailable",
    });
    assert.equal(smtp.handed.length, 0, adapter);
  }
});

test("without Entra plus SMTP: a message a person triggers goes from the system sender", async () => {
  const smtp = recordingSmtp();
  const mail = createMail({
    config: { adapter: "smtp", smtp: { ...SMTP_SETTINGS } },
    identityKind: "development",
    directory: memberDirectory(),
    smtpTransport: smtp.transport,
  });
  assert.deepEqual(senderFor(mail, SENDER_ID), { kind: "system" });
  assert.equal(canSendMail(mail), true);
  assert.equal(canSendMail(mail, { bulk: true }), true);
  assert.deepEqual(await sendThroughMail(mail, invitationTo(mail)), {
    status: "sent",
    address: RECIPIENT_ADDRESS,
  });
  assert.equal(smtp.handed.length, 1);
  // No person mailbox exists without Entra, so even a directory that
  // offers a Graph send (and ATLAS_MAIL=graph-delegated) is not a person
  // path: the system sender is the one path these messages have.
  const graph = [];
  const explicit = createMail({
    config: { adapter: "graph-delegated", smtp: { ...SMTP_SETTINGS } },
    identityKind: "development",
    directory: memberDirectory({
      sendMail: async (args) => {
        graph.push(args.objectId);
        return { status: "sent", address: RECIPIENT_ADDRESS };
      },
    }),
    smtpTransport: smtp.transport,
  });
  assert.deepEqual(senderFor(explicit, SENDER_ID), { kind: "system" });
  assert.deepEqual(await sendThroughMail(explicit, invitationTo(explicit)), {
    status: "sent",
    address: RECIPIENT_ADDRESS,
  });
  assert.equal(smtp.handed.length, 2);
  assert.deepEqual(graph, []);
  // Without SMTP settings nothing is sent, as before.
  const none = createMail({ identityKind: "development" });
  assert.equal(canSendMail(none), false);
  assert.deepEqual(await sendThroughMail(none, invitationTo(none)), {
    status: "unavailable",
  });
});

test("adapter selection (DG-403 B2): Entra plus ATLAS_MAIL=smtp with a bad SMTP block keeps each person's Graph mail and logs why", async () => {
  const directory = {
    sendMail: async ({ objectId }) => ({
      status: "sent",
      address: `${objectId}@example.invalid`,
    }),
  };
  for (const smtp of [
    undefined,
    { host: "", from: "atlas@example.invalid" },
    { host: "smtp.example.invalid", from: "atlas@example.invalid", tls: "x" },
  ]) {
    const config = { adapter: "smtp", ...(smtp ? { smtp } : {}) };
    const settings = mailConfigFrom(config, { identityKind: "entra" });
    assert.equal(settings.status, "invalid");
    assert.equal(settings.adapter, "graph-delegated");
    assert.equal(settings.smtp, undefined);
    const logged = [];
    const mail = createMail({
      config,
      identityKind: "entra",
      directory,
      logger: (event) => logged.push(event),
    });
    assert.deepEqual(logged, [
      { event: "mail-unavailable", reason: settings.reason },
    ]);
    assert.equal(mail.adapter, "graph-delegated");
    assert.deepEqual(mail.capabilities, {
      sendAsPerson: true,
      sendAsSystem: false,
    });
    assert.equal(canSendMail(mail), true);
    assert.deepEqual(senderFor(mail, SENDER_ID), {
      kind: "person",
      subjectId: SENDER_ID,
    });
  }
  // Without Entra the same settings still compose none.
  assert.equal(
    mailConfigFrom({ adapter: "smtp" }, { identityKind: "development" })
      .adapter,
    "none",
  );
});

test("adapter selection (DG-403 B2): complete SMTP settings without ATLAS_MAIL and without Entra compose none and log smtp-adapter-not-selected", () => {
  const smtp = { host: "smtp.example.invalid", from: "atlas@example.invalid" };
  for (const adapter of [undefined, "", "  "]) {
    const config = { ...(adapter === undefined ? {} : { adapter }), smtp };
    assert.deepEqual(mailConfigFrom(config, { identityKind: "development" }), {
      status: "invalid",
      adapter: "none",
      reason: "smtp-adapter-not-selected",
    });
    const logged = [];
    const mail = createMail({
      config,
      identityKind: "development",
      logger: (event) => logged.push(event),
    });
    assert.equal(mail.adapter, "none");
    assert.deepEqual(logged, [
      { event: "mail-unavailable", reason: "smtp-adapter-not-selected" },
    ]);
  }
  // Chosen on purpose: ATLAS_MAIL=none says nothing; with Entra the
  // settings add the system sender beside the person's mailbox.
  const quiet = [];
  createMail({
    config: { adapter: "none", smtp },
    identityKind: "development",
    logger: (event) => quiet.push(event),
  });
  assert.deepEqual(quiet, []);
  assert.equal(
    mailConfigFrom({ smtp }, { identityKind: "entra" }).status,
    "configured",
  );
});

test("smtp connection options (DG-403 B2): TLS 1.2 or newer with a trusted certificate, per TLS mode", () => {
  const base = { host: "smtp.example.invalid", from: "atlas@example.invalid" };
  const options = (tls) =>
    smtpConnectionOptions(smtpConfigFrom({ ...base, tls }));
  const pinned = (port, secure, requireTLS, ignoreTLS) => ({
    host: "smtp.example.invalid",
    port,
    secure,
    requireTLS,
    ignoreTLS,
    tls: { minVersion: "TLSv1.2", rejectUnauthorized: true },
  });
  const pick = ({ host, port, secure, requireTLS, ignoreTLS, tls }) => ({
    host,
    port,
    secure,
    requireTLS,
    ignoreTLS,
    tls,
  });
  assert.deepEqual(pick(options("starttls")), pinned(587, false, true, false));
  assert.deepEqual(pick(options("implicit")), pinned(465, true, false, false));
  assert.deepEqual(pick(options("none")), pinned(25, false, false, true));
  for (const tls of ["starttls", "implicit", "none"]) {
    const o = options(tls);
    assert.equal(o.logger, false);
    assert.equal(o.debug, false);
  }
});

test("single sends (DG-403 B2): a person adapter with only a BCC send cannot send one message", async () => {
  const bulkOnly = mailOf({
    directory: { sendBulkMail: async () => ({ status: "sent" }) },
  });
  assert.equal(canSendMail(bulkOnly), false);
  assert.equal(canSendMail(bulkOnly, { bulk: true }), true);
  const singleOnly = mailOf({
    directory: { sendMail: async () => ({ status: "sent", address: "x" }) },
  });
  assert.equal(canSendMail(singleOnly), true);
  assert.equal(canSendMail(singleOnly, { bulk: true }), false);
  const both = mailOf({
    directory: {
      sendMail: async () => ({ status: "sent", address: "x" }),
      sendBulkMail: async () => ({ status: "sent" }),
    },
  });
  assert.equal(canSendMail(both), true);
  assert.equal(canSendMail(both, { bulk: true }), true);
  const none = createMail({ identityKind: "development" });
  assert.equal(canSendMail(none), false);
  assert.equal(canSendMail(none, { bulk: true }), false);
});

test("invitation recipient (DG-398): smtp delivers to the invitation's address; graph-delegated and none never send it; a malformed or mixed recipient is refused", async (t) => {
  const h = await smtpHarness(t);
  const message = fiveMessages().invitation;
  const invited = "new.person@example.invalid";
  assert.deepEqual(
    await sendThroughMail(h.mail, {
      from: { kind: "system" },
      to: { invitation: invited },
      message,
    }),
    { status: "sent", address: invited },
  );
  assert.equal(h.receiver.messages.length, 1);
  const got = received(h.receiver.messages[0]);
  assert.deepEqual(got.to, [invited]);
  assert.equal(got.from, "atlas@example.invalid");
  for (const to of [
    { invitation: "Name <new.person@example.invalid>" },
    { invitation: "new.person@example.invalid\r\nBcc: x@example.invalid" },
    { invitation: "nobody" },
    { invitation: invited, objectId: RECIPIENT_ID },
  ])
    await assert.rejects(
      h.mail.send({
        from: { kind: "system" },
        to,
        subject: message.subject,
        html: message.html,
      }),
      TypeError,
    );
  await assert.rejects(
    h.mail.send({
      from: { kind: "system" },
      to: { sender: true, invitation: invited },
      bcc: [RECIPIENT_ID],
      subject: message.subject,
      html: message.html,
    }),
    TypeError,
  );
  assert.equal(h.receiver.messages.length, 1);
  const sent = [];
  const graph = createMail({
    config: { adapter: "graph-delegated" },
    identityKind: "entra",
    directory: memberDirectory({
      sendMail: async (args) => {
        sent.push(args);
        return { status: "sent", address: invited };
      },
    }),
  });
  assert.deepEqual(
    await sendThroughMail(graph, {
      from: { kind: "person", subjectId: SENDER_ID },
      to: { invitation: invited },
      message,
    }),
    { status: "unavailable" },
  );
  assert.deepEqual(sent, []);
  assert.deepEqual(
    await sendThroughMail(createNoMail(), {
      from: { kind: "system" },
      to: { invitation: invited },
      message,
    }),
    { status: "unavailable" },
  );
});
