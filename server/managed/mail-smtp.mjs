import { isIP } from "node:net";
import SMTPConnection from "nodemailer/lib/smtp-connection";
import MailComposer from "nodemailer/lib/mail-composer";
import { productName } from "./organization.mjs";
import { actingPerson } from "./acting-person.mjs";

/**
 * DG-403 (contract E1): the `smtp` mail adapter, the deployment's one system
 * sender (owner decision 2026-11-21). It sends as `ATLAS_MAIL_SMTP_FROM`,
 * both text forms (HTML with its inline images, and plain text), to members
 * whose address it reads from the identity's directory (`member`), never
 * from a request. One connection per message, no pool, no retry.
 *
 * Nothing here logs: nodemailer's connection logger and debug output are off, and a
 * refusal carries only its outcome, never the server's reply (which can name
 * an address) or the credentials.
 */
export const SMTP_TLS_MODES = Object.freeze(["starttls", "implicit", "none"]);
const DEFAULT_PORT = Object.freeze({ starttls: 587, implicit: 465, none: 25 });
const HOST =
  /^[A-Za-z0-9](?:[A-Za-z0-9.-]{0,251}[A-Za-z0-9])?$|^\[[0-9a-fA-F:.]{2,45}\]$/;
const LOOPBACK = new Set(["127.0.0.1", "localhost", "[::1]"]);
// One plain address, nothing a header could be built from.
const ADDRESS =
  /^[^\s@<>",;:\\()[\]]{1,64}@[A-Za-z0-9](?:[A-Za-z0-9.-]{0,251}[A-Za-z0-9])?$/;
const CREDENTIAL = /^[\x20-\x7e]{1,512}$/;
const TIMEOUT_MS = Object.freeze({
  connection: 10000,
  greeting: 10000,
  socket: 20000,
});
const LOOKUPS = 6;

/** One plain address, as the sender must be (also the setup mail test's recipient). */
export const validAddress = (value) =>
  typeof value === "string" && value.length <= 320 && ADDRESS.test(value);

/**
 * The validated SMTP settings `{ status, host, port, tls, from, user? }`
 * (`status` `configured`) or `{ status: "invalid", reason }`. The password
 * is non-enumerable, so it never reaches a log or a serialized status.
 * Plain SMTP (`tls: none`) with credentials is accepted only on loopback.
 */
export function smtpConfigFrom(input) {
  const invalid = (reason) => Object.freeze({ status: "invalid", reason });
  if (!input || typeof input !== "object")
    return invalid("smtp-not-configured");
  const host = typeof input.host === "string" ? input.host.trim() : "";
  if (!host) return invalid("smtp-no-host");
  if (!HOST.test(host)) return invalid("smtp-invalid-host");
  const tls =
    typeof input.tls === "string" && input.tls.trim() !== ""
      ? input.tls.trim()
      : "starttls";
  if (!SMTP_TLS_MODES.includes(tls)) return invalid("smtp-invalid-tls");
  let port = DEFAULT_PORT[tls];
  if (typeof input.port === "string" && input.port.trim() !== "") {
    if (!/^\d{1,5}$/.test(input.port.trim()))
      return invalid("smtp-invalid-port");
    port = +input.port.trim();
    if (port < 1 || port > 65535) return invalid("smtp-invalid-port");
  }
  const from = typeof input.from === "string" ? input.from.trim() : "";
  if (!from) return invalid("smtp-no-sender");
  if (!validAddress(from)) return invalid("smtp-invalid-sender");
  const user = typeof input.user === "string" ? input.user : "";
  const password = typeof input.password === "string" ? input.password : "";
  if ((user === "") !== (password === ""))
    return invalid("smtp-partial-credentials");
  if (user && (!CREDENTIAL.test(user) || !CREDENTIAL.test(password)))
    return invalid("smtp-invalid-credentials");
  if (user && tls === "none" && !LOOPBACK.has(host.toLowerCase()))
    return invalid("smtp-credentials-without-tls");
  const config = {
    status: "configured",
    host,
    port,
    tls,
    from,
    ...(user ? { user } : {}),
  };
  if (user) Object.defineProperty(config, "password", { value: password });
  return Object.freeze(config);
}

/**
 * nodemailer's SMTP connection options for validated settings. With
 * `config.address` (the setup test's checked address, setup-probes.mjs)
 * the connection goes to that address only, and TLS still checks the
 * certificate against `host` (the server name).
 */
export function smtpConnectionOptions(config) {
  const host = config.host.replace(/^\[|\]$/g, "");
  const pinned =
    typeof config.address === "string" && isIP(config.address) !== 0;
  return {
    host: pinned ? config.address : host,
    ...(pinned && isIP(host) === 0 ? { servername: host } : {}),
    port: config.port,
    secure: config.tls === "implicit",
    requireTLS: config.tls === "starttls",
    ignoreTLS: config.tls === "none",
    // As the database connection (postgres-options.mjs): TLS 1.2 or newer
    // and a certificate the system trusts, stated rather than inherited.
    tls: { minVersion: "TLSv1.2", rejectUnauthorized: true },
    connectionTimeout: TIMEOUT_MS.connection,
    greetingTimeout: TIMEOUT_MS.greeting,
    socketTimeout: TIMEOUT_MS.socket,
    logger: false,
    debug: false,
  };
}

// Marks where a failure happened: before the message was offered
// (`connect`: connection, TLS, greeting, sign-in) or while it was (`send`).
const inPhase = (phase, error) =>
  Object.assign(error instanceof Error ? error : new Error("SMTP failed."), {
    phase,
  });

/**
 * The default client over nodemailer's SMTP connection and MIME composer:
 * `sendMail(mail)` opens one connection, signs in when credentials are set,
 * offers the message once and quits; `verify()` connects and signs in only.
 * A failure carries `phase` (`connect` or `send`), which `smtpOutcome`
 * reads: nodemailer reports a connection that broke after the message was
 * handed over like one that never opened.
 */
export function smtpClient(config) {
  const open = async () => {
    const connection = new SMTPConnection(smtpConnectionOptions(config));
    const failed = new Promise((_, reject) =>
      connection.once("error", (error) => reject(error)),
    );
    failed.catch(() => {});
    const step = (run) => Promise.race([new Promise(run), failed]);
    try {
      await step((resolve) => connection.connect(resolve));
      if (config.user)
        await step((resolve, reject) =>
          connection.login(
            { user: config.user, pass: config.password },
            (error) => (error ? reject(error) : resolve()),
          ),
        );
    } catch (error) {
      connection.close();
      throw inPhase("connect", error);
    }
    return { connection, step };
  };
  return {
    async sendMail(mail) {
      const compiled = new MailComposer(mail).compile();
      const envelope = compiled.getEnvelope();
      const raw = await new Promise((resolve, reject) =>
        compiled.build((error, bytes) =>
          error ? reject(error) : resolve(bytes),
        ),
      );
      const { connection, step } = await open();
      try {
        await step((resolve, reject) =>
          connection.send(envelope, raw, (error, info) =>
            error ? reject(error) : resolve(info),
          ),
        );
      } catch (error) {
        connection.close();
        throw inPhase("send", error);
      }
      connection.quit();
    },
    async verify() {
      const { connection } = await open();
      connection.quit();
      return true;
    },
  };
}

/**
 * What a failed send means: `refused` (the server answered no while the
 * message was offered: a 5xx reply or every recipient refused, so nothing
 * left), `unavailable` (certainly not sent: no connection, TLS, greeting or
 * sign-in failed, or a 4xx reply) or `uncertain` (the connection broke or
 * timed out while the message was offered, so it may have left).
 */
export function smtpOutcome(error) {
  if (error?.phase !== "send") return "unavailable";
  const reply = Number(error?.responseCode);
  if (Number.isInteger(reply) && reply >= 500 && reply < 600) return "refused";
  if (Number.isInteger(reply) && reply >= 400 && reply < 500)
    return "unavailable";
  if (error?.code === "EENVELOPE") return "refused";
  return "uncertain";
}

/**
 * The adapter. `config` is `smtpConfigFrom`'s configured result,
 * `directory` the identity principals (`member`), `transport` a test seam:
 * `(config) => ({ sendMail(mail), verify() })`, `smtpClient` by default.
 * `MailError` comes from mail.mjs through `errors` to keep the import
 * one-way.
 */
export function createSmtpMail({
  config,
  directory,
  transport = smtpClient,
  errors,
}) {
  const client = transport(config);
  const { MailError, mailErrorFor } = errors;
  // `{status:"member", address}` or a status; a thrown sign-in request
  // passes through, any other failure is an outage (nothing sent).
  const recipient = async (objectId) => {
    if (typeof directory?.member !== "function")
      return { status: "unavailable" };
    let person;
    try {
      person = await directory.member(objectId);
    } catch (error) {
      if (error?.code === "directory-sign-in-required")
        throw new MailError("mail-unavailable", {
          outcome: "thrown",
          cause: error,
        });
      return { status: "unavailable" };
    }
    if (person?.status !== "member")
      return {
        status: ["unknown", "ineligible"].includes(person?.status)
          ? person.status
          : "unavailable",
      };
    const address = person.address ?? person.mail ?? null;
    return {
      status: "member",
      address: validAddress(address) ? address : null,
    };
  };
  const deliver = async (envelope, { subject, html, text, attachments }) => {
    try {
      await client.sendMail({
        from: { name: productName, address: config.from },
        ...envelope,
        subject,
        html,
        ...(text !== undefined ? { text } : {}),
        attachments: (attachments ?? []).map((a) => ({
          filename: a.name,
          content: a.contentBytes,
          encoding: "base64",
          contentType: a.contentType,
          cid: a.contentId,
          contentDisposition: "inline",
        })),
        disableFileAccess: true,
        disableUrlAccess: true,
      });
    } catch (error) {
      throw mailErrorFor(smtpOutcome(error));
    }
  };
  return Object.freeze({
    adapter: "smtp",
    capabilities: Object.freeze({ sendAsPerson: false, sendAsSystem: true }),
    bulk: true,
    async send({ from, to, bcc, ...message }) {
      if (from.kind !== "system")
        throw new MailError("mail-unavailable", { outcome: "unavailable" });
      // DG-398: an email invitation's address, from the stored row (the
      // port already checked its shape); nobody holds it in the directory.
      if (bcc === undefined && to.invitation !== undefined) {
        if (!validAddress(to.invitation)) throw mailErrorFor("no-address");
        await deliver({ to: to.invitation }, message);
        return { accepted: true, recipient: to.invitation };
      }
      if (bcc === undefined) {
        const person = await recipient(to.objectId.toLowerCase());
        if (person.status !== "member") throw mailErrorFor(person.status);
        if (person.address === null) throw mailErrorFor("no-address");
        await deliver({ to: person.address }, message);
        return { accepted: true, recipient: person.address };
      }
      // To the sender, BCC the members (directory.mjs sendBulkMail rules).
      const self = actingPerson();
      if (self === null) throw mailErrorFor("unavailable");
      const ids = [self, ...bcc].map((id) => id.toLowerCase());
      const found = new Array(ids.length);
      let next = 0;
      const worker = async () => {
        while (next < ids.length) {
          const index = next++;
          found[index] = await recipient(ids[index]);
        }
      };
      await Promise.all(
        Array.from({ length: Math.min(LOOKUPS, ids.length) }, worker),
      );
      if (found.some((person) => person.status === "unavailable"))
        throw mailErrorFor("unavailable");
      const sender = found[0];
      if (sender.status !== "member" || sender.address === null)
        throw mailErrorFor("no-address");
      const seen = new Set([sender.address.toLowerCase()]);
      const addresses = [];
      let skipped = 0;
      for (const person of found.slice(1)) {
        const key = person.address?.toLowerCase();
        if (person.status !== "member" || !key) skipped += 1;
        else if (!seen.has(key)) {
          seen.add(key);
          addresses.push(person.address);
        }
      }
      if (bcc.length > 0 && addresses.length === 0)
        throw mailErrorFor("empty", { skipped });
      await deliver(
        { to: sender.address, ...(addresses.length ? { bcc: addresses } : {}) },
        message,
      );
      return { accepted: true, addressed: addresses.length, skipped };
    },
    async ready() {
      try {
        return (await client.verify()) === true;
      } catch {
        return false;
      }
    },
  });
}
