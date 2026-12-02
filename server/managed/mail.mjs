import { MAIL_ADAPTERS } from "./config.mjs";
import { objectIdPattern } from "./identity-config.mjs";
import { MAIL_HTML_MAX, inlineImages } from "./directory.mjs";
import { emailPlainText } from "./atlas-email.mjs";
import { createSmtpMail, smtpConfigFrom } from "./mail-smtp.mjs";

/**
 * DG-403 (contract E1): the mail port. Atlas composes its five messages
 * (invitation, folder share, asset share, fix notice, announcement) in the
 * core (atlas-email.mjs); an adapter only transports them.
 *
 * The port: `capabilities` `{ sendAsPerson, sendAsSystem }`,
 * `send({ from, to, bcc?, subject, html, text, attachments })` and `ready()`.
 *
 * - `from` is `{ kind: "person", subjectId }` (the acting person's own
 *   mailbox) or `{ kind: "system" }` (the deployment's one sender address).
 * - `to` is `{ objectId }`: the directory object ID of one member, or
 *   (DG-398) `{ invitation }`: the address of an open email invitation, read
 *   from the stored invitation row and never from a request; only the
 *   system sender delivers it (`smtp`). Addresses
 *   never come from a request; the adapter resolves them from the directory.
 *   A message with `bcc` (announcements only, at most 99 object IDs) has
 *   `to: { sender: true }`: To the person the request acts as (the
 *   administrator), BCC the members.
 * - `send` resolves `{ accepted: true }` (with `recipient`, the address, for a
 *   single message, or `addressed` and `skipped` for a BCC message) or throws
 *   a `MailError` whose `code` is `mail-unavailable`, `mail-refused` or
 *   `mail-consent-needed`. It never retries and never logs an address, a
 *   subject or a body.
 * - `ready()` says whether a message could be sent now (the admin status),
 *   never `/health/ready`.
 *
 * Adapters, chosen by `ATLAS_MAIL` (config.mjs `MAIL_ENVIRONMENT`):
 *
 * - `graph-delegated` (default when the identity provider is `entra`):
 *   today's Microsoft Graph send from the person's own mailbox
 *   (directory.mjs `sendMail` / `sendBulkMail`), unchanged.
 * - `smtp`: the system sender (mail-smtp.mjs). With Entra sign-in (either
 *   `ATLAS_MAIL=smtp` or `graph-delegated` with `ATLAS_MAIL_SMTP_*`) the
 *   port carries both: the system sender only for messages nobody
 *   triggers, the person's own mailbox for the rest (owner decision
 *   2026-11-21).
 * - `none` (default otherwise): nothing is sent; the screens offer the
 *   copy-link path.
 *
 * All five messages are triggered by a person (the administrator or the
 * sharer acting in the request). With Entra sign-in each person has a
 * mailbox, so such a message goes from it or not at all, never from the
 * system sender (`senderFor`, `canSendMail`). Without Entra no person has
 * a mailbox, and the system sender, when `smtp` is configured, is the one
 * path they have.
 */
export { MAIL_ADAPTERS };
export const MAIL_ERROR_CODES = Object.freeze([
  "mail-unavailable",
  "mail-refused",
  "mail-consent-needed",
]);
/** The most BCC members of one message (directory.mjs BULK_MAIL_BCC_MAX). */
export const MAIL_BCC_MAX = 99;
const SUBJECT_MAX = 255;

/**
 * A refused send. `code` is one of MAIL_ERROR_CODES. `outcome` is the finer
 * status the core keeps acting on (directory.mjs `sendMail` statuses):
 * `unknown`, `ineligible`, `no-address`, `refused`, `empty` (mail-refused),
 * `unavailable` (certainly not sent), `uncertain` (may have left) or
 * `consent-required`. `skipped` counts BCC members without an address.
 * The message never names an address, subject or body.
 */
export class MailError extends Error {
  constructor(code, { outcome, skipped, cause } = {}) {
    super("Mail was not sent.", cause === undefined ? {} : { cause });
    this.name = "MailError";
    this.code = code;
    this.outcome = outcome ?? code;
    if (Number.isSafeInteger(skipped)) this.skipped = skipped;
  }
}

const CODE_OF = Object.freeze({
  unknown: "mail-refused",
  ineligible: "mail-refused",
  "no-address": "mail-refused",
  refused: "mail-refused",
  empty: "mail-refused",
  unavailable: "mail-unavailable",
  uncertain: "mail-unavailable",
  "consent-required": "mail-consent-needed",
});
/** The MailError for one directory-style status. */
export const mailErrorFor = (outcome, extra = {}) =>
  new MailError(CODE_OF[outcome] ?? "mail-unavailable", {
    outcome: CODE_OF[outcome] ? outcome : "invalid",
    ...extra,
  });

const text = (value, max) =>
  typeof value === "string" &&
  value.isWellFormed() &&
  value.trim().length > 0 &&
  value.length <= max;
// The subject: one line of at most 255 code points (directory.mjs).
const subjectLine = (value) =>
  typeof value === "string" &&
  value.isWellFormed() &&
  value.trim().length > 0 &&
  [...value].length <= SUBJECT_MAX &&
  ![...value].some((ch) => ch.codePointAt(0) < 32 || ch.codePointAt(0) === 127);

// DG-398: an invitation recipient is one plain address (the stored,
// normalised invitation row's), nothing a header could be built from; the
// same shape mail-smtp.mjs delivers to. `to: {invitation}` is reserved for
// deliverEmailInvitation (admin-services.mjs), which passes the address of
// the invitation row it has just stored, never a request's text; every
// other sender addresses a person by `objectId`.
const INVITATION_ADDRESS =
  /^[^\s@<>",;:\\()[\]]{1,64}@[A-Za-z0-9](?:[A-Za-z0-9.-]{0,251}[A-Za-z0-9])?$/;
const invitationAddress = (value) =>
  typeof value === "string" &&
  value.length <= 254 &&
  INVITATION_ADDRESS.test(value);

/** Throws TypeError unless `request` is a well-formed send request. */
function checkRequest(request) {
  const { from, to, bcc, subject, html, attachments } = request ?? {};
  if (
    !from ||
    (from.kind !== "system" &&
      (from.kind !== "person" || typeof from.subjectId !== "string")) ||
    !to ||
    (bcc === undefined
      ? to.invitation !== undefined
        ? !invitationAddress(to.invitation) || to.objectId !== undefined
        : typeof to.objectId !== "string" || !objectIdPattern.test(to.objectId)
      : to.sender !== true ||
        to.objectId !== undefined ||
        to.invitation !== undefined) ||
    (bcc !== undefined &&
      (!Array.isArray(bcc) ||
        bcc.length > MAIL_BCC_MAX ||
        bcc.some((id) => typeof id !== "string" || !objectIdPattern.test(id)) ||
        new Set(bcc.map((id) => id.toLowerCase())).size !== bcc.length)) ||
    !subjectLine(subject) ||
    !text(html, MAIL_HTML_MAX) ||
    (request.text !== undefined && !text(request.text, MAIL_HTML_MAX)) ||
    !inlineImages(attachments ?? [])
  )
    throw new TypeError("Invalid mail request.");
}

/**
 * `graph-delegated`: the person's own mailbox through the identity's
 * directory (directory.mjs), exactly as before the port. Graph carries one
 * body, so the HTML goes and `text` stays behind; the directory resolves the
 * address and sends as the request's acting person. A thrown directory
 * error (consent, sign-in, outage) passes as the MailError's `cause`.
 */
export function createGraphDelegatedMail({ directory } = {}) {
  const single = typeof directory?.sendMail === "function";
  const bulk = typeof directory?.sendBulkMail === "function";
  const thrown = (error) =>
    new MailError(
      error?.code === "consent-required"
        ? "mail-consent-needed"
        : "mail-unavailable",
      { outcome: "thrown", cause: error },
    );
  return Object.freeze({
    adapter: "graph-delegated",
    capabilities: Object.freeze({
      sendAsPerson: single || bulk,
      sendAsSystem: false,
    }),
    // `single`: one message to one member (directory `sendMail`); `bulk`: a
    // BCC message (`sendBulkMail`). Either makes the person a sender, but a
    // single message needs `single` (canSendMail).
    single,
    bulk,
    async send({ from, to, bcc, subject, html, attachments }) {
      if (from.kind !== "person")
        throw new MailError("mail-unavailable", { outcome: "unavailable" });
      let outcome;
      try {
        if (bcc !== undefined) {
          if (!bulk)
            throw new MailError("mail-unavailable", { outcome: "unavailable" });
          outcome = await directory.sendBulkMail({
            bcc,
            subject,
            html,
            attachments,
          });
        } else {
          // DG-398: an invitation goes to an address nobody in the directory
          // holds yet; a person's mailbox never sends it.
          if (!single || to.invitation !== undefined)
            throw new MailError("mail-unavailable", { outcome: "unavailable" });
          outcome = await directory.sendMail({
            objectId: to.objectId,
            subject,
            html,
            attachments,
          });
        }
      } catch (error) {
        if (error instanceof MailError) throw error;
        throw thrown(error);
      }
      if (outcome?.status === "sent")
        return bcc !== undefined
          ? {
              accepted: true,
              addressed: outcome.addressed,
              skipped: outcome.skipped,
            }
          : { accepted: true, recipient: outcome.address };
      throw mailErrorFor(outcome?.status, {
        ...(Number.isSafeInteger(outcome?.skipped)
          ? { skipped: outcome.skipped }
          : {}),
      });
    },
    // Graph has no cheap send probe: ready when a person could send.
    ready: async () => single || bulk,
  });
}

/** `none`: nothing is sent; the screens offer the copy-link path. */
export function createNoMail() {
  return Object.freeze({
    adapter: "none",
    capabilities: Object.freeze({ sendAsPerson: false, sendAsSystem: false }),
    bulk: false,
    async send() {
      throw new MailError("mail-unavailable", { outcome: "unavailable" });
    },
    ready: async () => false,
  });
}

/**
 * The validated mail settings `{ status, adapter, reason?, smtp? }`:
 * `status` `default` (no key set), `configured` or `invalid` (with a
 * `reason`, never a value). `identityKind` picks the default: `entra` sends
 * as the person (`graph-delegated`), anything else sends nothing.
 */
export function mailConfigFrom(input, { identityKind } = {}) {
  const fallback = identityKind === "entra" ? "graph-delegated" : "none";
  if (input === null || input === undefined)
    return Object.freeze({ status: "default", adapter: fallback });
  const selected =
    typeof input.adapter === "string" && input.adapter.trim() !== "";
  const adapter = selected ? input.adapter.trim() : fallback;
  if (!MAIL_ADAPTERS.includes(adapter))
    return Object.freeze({
      status: "invalid",
      adapter: "none",
      reason: "unknown-adapter",
    });
  const smtp = input.smtp ? smtpConfigFrom(input.smtp) : null;
  // `smtp` that does not validate: with Entra sign-in every message a person
  // triggers still goes from their own mailbox (graph-delegated), so only
  // the system sender is missing; otherwise nothing can be sent.
  if (adapter === "smtp" && smtp?.status !== "configured")
    return Object.freeze({
      status: "invalid",
      adapter: identityKind === "entra" ? "graph-delegated" : "none",
      reason: smtp?.reason ?? "smtp-not-configured",
    });
  // Usable SMTP settings without `ATLAS_MAIL` and without Entra: the default
  // is `none`, so they send nothing; say so instead of ignoring them.
  if (!selected && adapter === "none" && smtp?.status === "configured")
    return Object.freeze({
      status: "invalid",
      adapter: "none",
      reason: "smtp-adapter-not-selected",
    });
  // graph-delegated: an SMTP block adds the system sender only when usable.
  return Object.freeze({
    status: smtp && smtp.status !== "configured" ? "invalid" : "configured",
    adapter,
    ...(smtp && smtp.status !== "configured" ? { reason: smtp.reason } : {}),
    ...(adapter !== "none" && smtp?.status === "configured" ? { smtp } : {}),
  });
}

/**
 * Combines a person sender and a system sender into the one port the
 * services use; `send` routes on `from.kind`, after checking the request.
 * `personMailbox` says whether people have their own mailbox (Entra
 * sign-in; by default whenever a person sender is given): then a message a
 * person triggers is sent as that person or not at all. `triggered` is how
 * such a message goes: `{ kind, able, single, bulk }` (the sender kind,
 * whether it can send at all, whether it can send one message to one
 * member, whether it can send a BCC message).
 */
export function mailPort({
  adapter,
  person = null,
  system = null,
  personMailbox = person !== null,
}) {
  const capabilities = Object.freeze({
    sendAsPerson: person?.capabilities.sendAsPerson === true,
    sendAsSystem: system?.capabilities.sendAsSystem === true,
  });
  // `single`: whether one message to one member can go (an adapter without
  // a `single` flag sends both kinds); `bulk`: whether a BCC message can.
  const asPerson = Object.freeze({
    kind: "person",
    able: capabilities.sendAsPerson,
    single: capabilities.sendAsPerson && person.single !== false,
    bulk: capabilities.sendAsPerson && person.bulk === true,
  });
  const triggered =
    personMailbox !== true && capabilities.sendAsSystem
      ? Object.freeze({
          kind: "system",
          able: true,
          single: system.single !== false,
          bulk: system.bulk === true,
        })
      : asPerson;
  return Object.freeze({
    adapter,
    capabilities,
    personMailbox: personMailbox === true,
    triggered,
    bulk:
      (capabilities.sendAsPerson && person.bulk === true) ||
      (capabilities.sendAsSystem && system.bulk === true),
    async send(request) {
      checkRequest(request);
      const sender = request.from.kind === "person" ? person : system;
      const able =
        request.from.kind === "person"
          ? capabilities.sendAsPerson
          : capabilities.sendAsSystem;
      if (!sender || !able)
        throw new MailError("mail-unavailable", { outcome: "unavailable" });
      return sender.send(request);
    },
    async ready() {
      for (const sender of [person, system])
        if (sender && (await sender.ready().catch(() => false)) === true)
          return true;
      return false;
    },
  });
}

/**
 * The composed mail port. `config` is `services.mail` (config.mjs);
 * `directory` the identity principals (Graph send and the recipient lookup
 * of `smtp`); `logger` receives `mail-unavailable` with a reason when a
 * setting is not usable, never a value; `privateNetworks` is
 * ATLAS_PROBE_PRIVATE_NETWORKS (config.mjs services.setup
 * .probePrivateNetworks), the address policy of every SMTP connection
 * (DG-521, mail-smtp.mjs `smtpAddressPolicy`); `smtpTransport` and
 * `smtpResolve` (the SMTP name lookup) are test seams.
 * Never throws: SMTP settings that are not usable compose `graph-delegated`
 * with Entra sign-in (each person's own mailbox, no system sender) and
 * `none` otherwise; an unknown adapter composes `none` (unreachable from
 * the server since owner 2026-11-30: `loadManagedConfig` refuses to start
 * on an `ATLAS_MAIL` that names no adapter).
 */
export function createMail({
  config,
  identityKind,
  directory,
  logger = () => {},
  privateNetworks = "allow",
  smtpTransport,
  smtpResolve,
} = {}) {
  const settings = mailConfigFrom(config, { identityKind });
  // Entra sign-in gives each person a mailbox (owner decision 2026-11-21).
  const personMailbox = identityKind === "entra";
  if (settings.status === "invalid")
    logger({ event: "mail-unavailable", reason: settings.reason });
  const system = settings.smtp
    ? createSmtpMail({
        config: settings.smtp,
        directory,
        errors: { MailError, mailErrorFor },
        privateNetworks,
        ...(smtpResolve ? { resolve: smtpResolve } : {}),
        ...(smtpTransport ? { transport: smtpTransport } : {}),
      })
    : null;
  // With Entra sign-in `smtp` adds the system sender beside the person's
  // mailbox; it never replaces it.
  if (
    settings.adapter === "graph-delegated" ||
    (settings.adapter === "smtp" && personMailbox)
  )
    return mailPort({
      adapter: settings.adapter,
      person: createGraphDelegatedMail({ directory }),
      system,
      personMailbox,
    });
  if (settings.adapter === "smtp")
    return mailPort({ adapter: "smtp", system, personMailbox });
  return mailPort({ adapter: "none", system: createNoMail(), personMailbox });
}

/**
 * The port a service uses: the composed one, or, for a service built
 * without one (its tests), today's Graph send through its directory.
 */
export const mailOf = (config, directory = config?.directory) =>
  config?.mail ??
  mailPort({
    adapter: "graph-delegated",
    person: createGraphDelegatedMail({ directory }),
  });

/**
 * Whether the port can send a message a person triggers: one message to
 * one member (the adapter's single send), or with `bulk` a BCC message.
 * With Entra sign-in only the person's own mailbox counts.
 */
export const canSendMail = (mail, { bulk = false } = {}) =>
  mail.triggered.able === true &&
  (bulk ? mail.triggered.bulk === true : mail.triggered.single === true);

/**
 * Whether the deployment sends no email at all by choice (`none`, contract
 * E1 criterion 3): the routes then answer the copy-link path instead of an
 * outage, and nothing is attempted, claimed, limited or audited.
 */
export const mailOff = (mail) => mail.adapter === "none";

/**
 * Who a message the person `subjectId` triggers comes from: that person
 * whenever people have a mailbox (Entra sign-in), even when they cannot
 * send now (the send is then `unavailable`, never the system sender);
 * otherwise the system sender when one is configured.
 */
export const senderFor = (mail, subjectId) =>
  mail.triggered.kind === "system"
    ? { kind: "system" }
    : { kind: "person", subjectId };

/**
 * Sends one composed message (`{subject, html, attachments}`) through the
 * port, adding its plain-text form, and answers in the directory's status
 * terms the services act on: `{status:"sent", address}` (single),
 * `{status:"sent", addressed, skipped}` (BCC), or `{status, skipped?}` for a
 * refusal. A directory error the Graph adapter passed through (consent,
 * sign-in, outage) is thrown again as it was, so callers keep handling it.
 */
export async function sendThroughMail(mail, { from, to, bcc, message }) {
  let result;
  try {
    result = await mail.send({
      from,
      to,
      ...(bcc !== undefined ? { bcc } : {}),
      subject: message.subject,
      html: message.html,
      text: emailPlainText(message.html),
      attachments: message.attachments,
    });
  } catch (error) {
    if (!(error instanceof MailError)) throw error;
    if (error.outcome === "thrown") throw error.cause;
    return {
      status: error.outcome,
      ...(error.skipped !== undefined ? { skipped: error.skipped } : {}),
    };
  }
  return bcc !== undefined
    ? { status: "sent", addressed: result.addressed, skipped: result.skipped }
    : { status: "sent", address: result.recipient };
}
