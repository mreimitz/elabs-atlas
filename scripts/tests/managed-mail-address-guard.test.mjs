// DG-521: the running mailer (mail.mjs createMail, the `smtp` adapter of
// mail-smtp.mjs) under the connection tests' address guard. Every SMTP
// connection resolves the host itself, checks every answer under
// ATLAS_PROBE_PRIVATE_NETWORKS and connects to the checked address only,
// with TLS checking the certificate against the host name. The resolver is
// injected and nodemailer's connect is replaced by a recorder that refuses,
// so nothing here reaches DNS or a network, and a missing guard fails a test
// (the recorder would see the host name or a refused address).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import SMTPConnection from "nodemailer/lib/smtp-connection";
import { createMail } from "../../server/managed/mail.mjs";

const PUBLIC = "93.184.215.14";
const HOST = "smtp.example.test";

const answer = (address) => [
  { address, family: address.includes(":") ? 6 : 4 },
];

/**
 * The composed mailer with SMTP to `host`, the resolver answering `answers`
 * (an array, or a function of the call number) and every connection
 * recorded: `reached` lists `{ host, servername }` of each one opened.
 */
function mailer(t, answers, { host = HOST, privateNetworks } = {}) {
  const reached = [];
  const resolved = [];
  t.mock.method(SMTPConnection.prototype, "connect", function () {
    reached.push({
      host: this.options.host,
      servername: this.options.servername,
    });
    setImmediate(() =>
      this.emit(
        "error",
        Object.assign(new Error("connect refused (test: no network)"), {
          code: "ECONNECTION",
        }),
      ),
    );
  });
  t.after(() => t.mock.restoreAll());
  const mail = createMail({
    config: {
      adapter: "smtp",
      smtp: { host, port: "587", tls: "starttls", from: "atlas@example.test" },
    },
    identityKind: "better-auth",
    ...(privateNetworks ? { privateNetworks } : {}),
    smtpResolve: async (name) => {
      resolved.push(name);
      return typeof answers === "function" ? answers(resolved.length) : answers;
    },
  });
  const send = () =>
    mail.send({
      from: { kind: "system" },
      to: { invitation: "invitee@example.test" },
      subject: "Invitation",
      html: "<p>Join Atlas.</p>",
      text: "Join Atlas.",
    });
  return { mail, send, reached, resolved };
}

async function assertRefused(t, addresses, options = {}) {
  for (const address of addresses) {
    const m = mailer(t, answer(address), options);
    assert.equal(await m.mail.ready(), false, address);
    await assert.rejects(m.send(), { outcome: "unavailable" }, address);
    assert.deepEqual(m.reached, [], address);
    assert.deepEqual(m.resolved, [HOST, HOST], address);
  }
}

test("mailer: link-local, cloud metadata and other refused addresses are never connected to", async (t) => {
  await assertRefused(t, [
    "169.254.169.254",
    "168.63.129.16",
    "100.100.100.200",
    "fd00:ec2::254",
    "fe80::1",
    "0.0.0.0",
    "224.0.0.1",
    "::ffff:169.254.169.254",
  ]);
  // An address typed as the host is checked the same way, without a lookup.
  for (const host of ["169.254.169.254", "[fe80::1]"]) {
    const m = mailer(t, answer(PUBLIC), { host });
    assert.equal(await m.mail.ready(), false, host);
    assert.deepEqual(m.reached, [], host);
    assert.deepEqual(m.resolved, [], host);
  }
});

test("mailer: private networks and a loopback relay are refused when ATLAS_PROBE_PRIVATE_NETWORKS is deny", async (t) => {
  await assertRefused(
    t,
    [
      "10.0.0.5",
      "172.16.0.1",
      "192.168.1.1",
      "fd12:3456::1",
      "127.0.0.1",
      "::1",
    ],
    { privateNetworks: "deny" },
  );
});

test("mailer: a public address, and by default a private one or a loopback relay, is reached at the checked address with the host as TLS server name", async (t) => {
  for (const [address, privateNetworks] of [
    [PUBLIC, "deny"],
    [PUBLIC, undefined],
    ["10.0.0.5", undefined],
    ["fd12:3456::1", "allow"],
    ["127.0.0.1", undefined],
  ]) {
    const m = mailer(t, answer(address), { privateNetworks });
    assert.equal(await m.mail.ready(), false);
    assert.deepEqual(m.reached, [{ host: address, servername: HOST }]);
  }
});

test("mailer: a name that resolves to any refused address is refused whole (DNS rebinding)", async (t) => {
  for (const answers of [
    [
      { address: PUBLIC, family: 4 },
      { address: "169.254.169.254", family: 4 },
    ],
    [
      { address: PUBLIC, family: 4 },
      { address: "fe80::1", family: 6 },
    ],
  ]) {
    const m = mailer(t, answers);
    assert.equal(await m.mail.ready(), false);
    await assert.rejects(m.send(), { outcome: "unavailable" });
    assert.deepEqual(m.reached, []);
  }
});

test("mailer: every connection checks the host again, so a host that later points at a refused address is refused", async (t) => {
  // The setup test passed on a public answer; afterwards the name points at
  // the metadata address.
  const m = mailer(t, (call) =>
    answer(call === 1 ? PUBLIC : "169.254.169.254"),
  );
  assert.equal(await m.mail.ready(), false);
  await assert.rejects(m.send(), { outcome: "unavailable" });
  assert.deepEqual(m.resolved, [HOST, HOST]);
  assert.deepEqual(m.reached, [{ host: PUBLIC, servername: HOST }]);
});

test("mailer: composition passes ATLAS_PROBE_PRIVATE_NETWORKS to the mail port", () => {
  const composition = readFileSync(
    new URL("../../server/managed/composition.mjs", import.meta.url),
    "utf8",
  );
  const start = composition.indexOf("(seams.createMail ?? createMail)({");
  assert.ok(start > 0);
  const call = composition.slice(
    start,
    composition.indexOf("\n      });", start),
  );
  assert.match(
    call,
    /privateNetworks: services\?\.setup\?\.probePrivateNetworks \?\? "allow",/,
  );
});
