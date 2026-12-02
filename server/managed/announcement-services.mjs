import {
  canSendMail,
  mailOf,
  mailOff,
  senderFor,
  sendThroughMail,
} from "./mail.mjs";
import { createHash, randomUUID } from "node:crypto";
import { StoreError } from "./store-errors.mjs";
import { createServiceContext, validateRequest } from "./service-context.mjs";
import { directorySignInRequired } from "./identity-errors.mjs";
import {
  createAdministratorAuthority,
  loadAdministrationFacts,
} from "./facts.mjs";
import { evaluateAdministration } from "./policy.mjs";
import { validateManagedModel } from "./projections.mjs";
import { ANNOUNCEMENT_SUBJECT_MAX, announcementEmail } from "./atlas-email.mjs";
import {
  ANNOUNCEMENT_TEXT_MAX,
  announcementBlocks,
  announcementSentence,
} from "./announcement-text.mjs";
import { ANNOUNCEMENT_BATCH_SIZE } from "./repositories/announcements.mjs";
import { homeActor } from "./home-access.mjs";

/**
 * DG-312 announcement emails (docs/managed-platform-contract.md,
 * Announcements). An administrator (`admin.announcements.manage`,
 * untargeted; everyone else 404) writes an announcement, previews the exact
 * email, sends a test of it to themselves and then sends it to everyone who
 * uses Atlas: signed in at least once or invited, and not suspended. The
 * recipients come only from the people store (subject ids) and the directory
 * (their addresses, looked up when a batch is sent), never from a request.
 *
 * Delivery: one message per batch from the administrator's mailbox
 * (delegated Mail.Send, `directory.sendBulkMail`), To the administrator
 * and at most 99 others as BCC, so no message has more than 100 recipients.
 * The announcement and its batches are recorded before anything is sent,
 * and each batch is claimed (`pending` or `failed` to `sending`) in its own
 * gated transaction before its message leaves, so a double click, a retried
 * request or a reload never sends a batch twice. A batch ends `sent`,
 * `failed` (certainly not sent; "Retry the failed batches" claims it again)
 * or `uncertain` (Graph did not answer clearly; never sent again). A batch
 * still `sending` after ANNOUNCEMENT_LIMITS.stuckMs (the request died) shows
 * as uncertain.
 */
export const ANNOUNCEMENT_ACTION = "admin.announcements.manage";
export const ANNOUNCEMENT_LIMITS = Object.freeze({
  // Tests one administrator may send themselves per window.
  tests: 10,
  testWindowMs: 60 * 60 * 1000,
  // The same draft (subject, text, release) is refused again for a day.
  duplicateWindowMs: 24 * 60 * 60 * 1000,
  // Announcements the history shows.
  history: 50,
  // A batch claimed this long ago and never finished counts as uncertain.
  stuckMs: 10 * 60 * 1000,
  // DG-494: the latest "show on Home until" a new announcement may carry.
  homeMs: 366 * 24 * 60 * 60 * 1000,
});
const STOPPING = new Set(["unavailable", "refused", "no-address"]);
/** A StoreError whose `reason` the routes turn into a precise sentence. */
const refusal = (code, reason) =>
  Object.assign(new StoreError(code), { reason });

/** The draft's identity: SHA-256 of its subject, text and release. */
export function announcementFingerprint({ subject, text, releaseVersion }) {
  return createHash("sha256")
    .update(JSON.stringify([subject, text, releaseVersion ?? null]))
    .digest("hex");
}

const HOME_UNTIL =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,9})?(?:Z|[+-](\d{2}):(\d{2}))$/;

/**
 * DG-494: "show on Home until" as a draft carries it, an RFC 3339
 * date-time with its offset (`Z` or `+hh:mm`), as epoch milliseconds; null
 * when absent. Anything else is invalid-input.
 */
export function announcementHomeUntil(value) {
  if (value === undefined || value === null) return null;
  const parts = typeof value === "string" ? HOME_UNTIL.exec(value) : null;
  if (!parts) throw new StoreError("invalid-input");
  const [year, month, day, hour, minute, second] = parts
    .slice(1, 7)
    .map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day ||
    hour > 23 ||
    minute > 59 ||
    second > 59 ||
    (parts[7] !== undefined && (+parts[7] > 23 || +parts[8] > 59))
  )
    throw new StoreError("invalid-input");
  const at = Date.parse(value);
  if (!Number.isFinite(at)) throw new StoreError("invalid-input");
  return at;
}

/**
 * The draft `input` (AnnouncementDraft) checked beyond its schema: the
 * subject one line of visible text, the text well formed with something to
 * show. The subject is trimmed; the text is kept as written. DG-494: the
 * optional `homeUntil` (announcementHomeUntil) is checked here, outside the
 * schema, and returned as epoch milliseconds or null; it is not part of
 * the draft's fingerprint.
 */
export function announcementDraft(input) {
  const { homeUntil: until, ...rest } =
    input && typeof input === "object" && !Array.isArray(input) ? input : {};
  validateRequest(
    "AnnouncementDraft",
    input && typeof input === "object" && !Array.isArray(input) ? rest : input,
  );
  const homeUntil = announcementHomeUntil(until);
  const subject = input.subject.trim();
  const { text } = input;
  if (
    !subject ||
    !subject.isWellFormed() ||
    [...subject].length > ANNOUNCEMENT_SUBJECT_MAX ||
    [...subject].some(
      (ch) => ch.codePointAt(0) < 32 || ch.codePointAt(0) === 127,
    )
  )
    throw new StoreError("invalid-input");
  if (!text.isWellFormed() || [...text].length > ANNOUNCEMENT_TEXT_MAX)
    throw new StoreError("invalid-input");
  const blocks = announcementBlocks(text);
  if (blocks.length === 0) throw new StoreError("invalid-input");
  // DG-494: a tab shows as two spaces, so one paragraph or list item can
  // outgrow the text; the Home answer's blocks hold at most 10,000 points
  // each. At most 5,000 blocks and 5,000 items need no check under the
  // 10,000-point text: a list line takes at least three points ("- " and
  // its line break) and a paragraph line two ("x" and its line break), and
  // two paragraph lines in a row are one block, so a text alternating them
  // gives at most 4,000 blocks, and a list at most 3,334 items.
  const tooLong = (value) => [...value].length > ANNOUNCEMENT_TEXT_MAX;
  if (
    blocks.some((block) =>
      block.kind === "p" ? tooLong(block.text) : block.items.some(tooLong),
    )
  )
    throw refusal("invalid-input", "block-too-long");
  return {
    subject,
    text,
    releaseVersion: input.releaseVersion ?? null,
    homeUntil,
  };
}

/** Split `ids` into batches of at most ANNOUNCEMENT_BATCH_SIZE (one empty batch when none). */
export function announcementBatches(ids) {
  const batches = [];
  for (let at = 0; at < ids.length; at += ANNOUNCEMENT_BATCH_SIZE)
    batches.push(ids.slice(at, at + ANNOUNCEMENT_BATCH_SIZE));
  return batches.length ? batches : [[]];
}

/**
 * DG-494: a new announcement's "show on Home until" `homeUntil` (epoch ms or
 * null) checked against `now`: ahead of it and at most
 * ANNOUNCEMENT_LIMITS.homeMs later, else invalid-input.
 */
function homeWindow(homeUntil, now) {
  if (
    homeUntil !== null &&
    (homeUntil <= now || homeUntil > now + ANNOUNCEMENT_LIMITS.homeMs)
  )
    throw new StoreError("invalid-input");
}

/**
 * DG-494: whether `stored` (`{fingerprint, homeUntil}`, `homeUntil` an ISO
 * time or null) is what the same key with `draft` would record again (the
 * same draft and the same Home mark), else the key answers 409
 * `idempotency-conflict`. The caller checks the kind (email or Home-only).
 */
function sameAnnouncement(stored, draft, fingerprint) {
  const until = stored.homeUntil === null ? null : Date.parse(stored.homeUntil);
  return stored.fingerprint === fingerprint && until === draft.homeUntil;
}

/**
 * One announcement as the history shows it (AnnouncementSummary). `now`
 * decides whether a batch still `sending` is in flight or uncertain.
 */
export function announcementSummary(row, batches, { actorId, now }) {
  const stuck = now - ANNOUNCEMENT_LIMITS.stuckMs;
  const states = batches.map((batch) =>
    batch.status === "sending" && Date.parse(batch.claimedAt) <= stuck
      ? { ...batch, status: "uncertain" }
      : batch,
  );
  const people = (status) =>
    states
      .filter((batch) => batch.status === status)
      .reduce((sum, batch) => sum + batch.people, 0);
  const failedBatches = states.filter((batch) => batch.status === "failed");
  const busy = states.some(
    (batch) => batch.status === "pending" || batch.status === "sending",
  );
  const sent = people("sent");
  const uncertain = people("uncertain");
  const status = busy
    ? "sending"
    : states.every((batch) => batch.status === "sent")
      ? "sent"
      : sent === 0 && uncertain === 0
        ? "failed"
        : "partly-failed";
  const reasons = [...new Set(failedBatches.map((batch) => batch.reason))];
  return {
    id: row.id,
    subject: row.subject,
    releaseVersion: row.releaseVersion,
    sender: { id: row.senderId, displayName: row.senderName },
    mine: row.senderId === actorId,
    createdAt: row.createdAt,
    sentAt: row.sentAt,
    recipients: row.recipientCount,
    status,
    batches: states.length,
    sentPeople: sent,
    failedBatches: failedBatches.length,
    failedPeople: people("failed"),
    uncertainPeople: uncertain,
    failureReason: reasons.length === 1 ? reasons[0] : null,
  };
}

/**
 * `config`: the service context (`context`, or what createServiceContext
 * takes), `directory` (the identity principals: `sendBulkMail` with
 * delegated mail), `origin` (the public origin the email links to),
 * `releases` (async: the release notes as `{version, date, title,
 * paragraphs, changes}`, newest first), `administratorEvidence` and
 * `logger`.
 */
export function createAnnouncementServices(config) {
  const c = config.context ?? createServiceContext(config);
  const tenantId = c.settings.tenantId;
  const log = typeof config.logger === "function" ? config.logger : () => {};
  const administrators = createAdministratorAuthority({
    tenantId,
    groupEvidence: config.administratorEvidence,
  });
  const releases = async () => {
    if (typeof config.releases !== "function") return [];
    const found = await config.releases();
    return Array.isArray(found) ? found : [];
  };

  /**
   * Current administrator evidence for `admin.announcements.manage`, else
   * not-found. `options` go to `authenticate` (`{effect: "mutation"}` for
   * an operation that sends email).
   */
  async function administrator(tx, actor, options) {
    const state = await c.authenticate(tx, actor, options);
    const facts = await loadAdministrationFacts(tx, {
      tenantId,
      actor,
      now: state.now,
      action: ANNOUNCEMENT_ACTION,
      authority: administrators,
      readBudget: state.readBudget,
      subjectId: null,
      countAdministrators: false,
    });
    const decision = evaluateAdministration({
      actor,
      action: ANNOUNCEMENT_ACTION,
      facts,
      now: state.now,
    });
    if (!decision.allowed)
      throw new StoreError(
        decision.code === "authentication-required"
          ? "authentication-required"
          : ["gate-closed", "forbidden", "not-found"].includes(decision.code)
            ? "not-found"
            : "unavailable",
      );
    return state;
  }

  // DG-403: the mail port (mail.mjs); without one, today's Graph send
  // through the directory.
  const port = mailOf(config);
  // DG-403 B2 (contract E1 criterion 3): with `ATLAS_MAIL=none` the
  // deployment sends no email by choice, so a test, send or retry is 409
  // `conflict` (nothing is written, claimed or limited), never an outage;
  // the overview's `email` is false and the tab says so first.
  const mailer = () => {
    if (mailOff(port)) throw refusal("conflict", "email");
    if (!canSendMail(port, { bulk: true }) || !config.origin)
      throw refusal("unavailable", "email");
    return port;
  };

  /** The release `version` as the email takes it, else invalid-input. */
  async function release(version) {
    if (version === null) return null;
    const found = (await releases()).find((note) => note.version === version);
    if (!found) throw new StoreError("invalid-input");
    return {
      version: found.version,
      date: found.date ?? null,
      paragraphs: found.paragraphs,
      changes: found.changes,
    };
  }

  /** The email of `draft` from `senderName`; too long is invalid-input. */
  function email(draft, notes, senderName, test = false) {
    try {
      return announcementEmail({
        senderName,
        subject: draft.subject,
        text: draft.text,
        release: notes,
        origin: config.origin,
        test,
      });
    } catch (error) {
      if (error instanceof RangeError)
        throw refusal("invalid-input", "too-long");
      throw error;
    }
  }

  async function senderName(tx, actor) {
    const sender = await tx.readModels.subjects.get({ tenantId, id: actor.id });
    if (!sender) throw new StoreError("not-found");
    return sender.displayName;
  }

  /**
   * Sends the batches of announcement `id` whose status is one of `from`,
   * one claim at a time, as `actor` (the sender). Stops at the first batch
   * that certainly failed (the rest still pending are marked failed with
   * the same reason) or is uncertain. `consent-required` or
   * `directory-sign-in-required` before anything left in this call is
   * thrown; after, it stops. Resolves to `{sent}` (batches this call sent).
   */
  async function deliver(actor, id, from, message) {
    const mail = mailer();
    const batches = await c.store.read(async (tx) => {
      await c.authenticate(tx, actor, { effect: "mutation" });
      return tx.announcements.batches({ ids: [id] });
    });
    let sent = 0;
    const stop = (reason) =>
      c.store.transaction(async (tx) => {
        await c.authenticate(tx, actor);
        await tx.announcements.failPending({
          announcementId: id,
          reason,
          now: new Date(c.clock()),
        });
      });
    const finish = (claim, outcome) =>
      c.store.transaction(async (tx) => {
        await c.authenticate(tx, actor);
        return tx.announcements.finishBatch({
          announcementId: id,
          position: claim.position,
          at: new Date(claim.claimedAt),
          now: new Date(c.clock()),
          ...outcome,
        });
      });
    for (const batch of batches) {
      if (!from.includes(batch.status)) continue;
      // Each batch rechecks administrator evidence, so a person who loses
      // the role (or is suspended) mid-send sends no further batch.
      const claim = await c.store.transaction(async (tx) => {
        await administrator(tx, actor, { effect: "mutation" });
        const claimed = await tx.announcements.claimBatch({
          announcementId: id,
          position: batch.position,
          from,
          actorId: actor.id,
          at: new Date(c.clock()),
        });
        if (!claimed) return null;
        const objects = await tx.announcements.objectIds({
          tenantId,
          ids: claimed.recipientIds,
        });
        return { ...claimed, objects };
      });
      if (!claim) continue;
      const seen = new Set();
      const bcc = [];
      for (const subjectId of claim.recipientIds) {
        const objectId = claim.objects.get(subjectId)?.toLowerCase();
        if (objectId && !seen.has(objectId)) {
          seen.add(objectId);
          bcc.push(objectId);
        }
      }
      const left = claim.recipientIds.length - bcc.length;
      let outcome;
      try {
        outcome = await sendThroughMail(mail, {
          from: senderFor(mail, actor.id),
          to: { sender: true },
          bcc,
          message,
        });
      } catch (error) {
        const reason =
          error?.code === "consent-required"
            ? "consent-required"
            : directorySignInRequired(error)
              ? "directory-sign-in-required"
              : null;
        if (reason) {
          await finish(claim, { status: "failed", reason });
          await stop(reason);
          if (sent === 0) throw error;
          break;
        }
        log({ event: "announcement-batch-uncertain" });
        await finish(claim, { status: "uncertain" });
        await stop("unavailable");
        break;
      }
      const status = outcome?.status;
      if (status === "sent" || status === "empty") {
        await finish(claim, {
          status: "sent",
          addressed: status === "sent" ? outcome.addressed : 0,
          skipped: (outcome.skipped ?? 0) + left,
        });
        sent += 1;
        continue;
      }
      if (status === "uncertain") {
        log({ event: "announcement-batch-uncertain" });
        await finish(claim, { status: "uncertain" });
        await stop("unavailable");
        break;
      }
      const reason = STOPPING.has(status) ? status : "unavailable";
      await finish(claim, { status: "failed", reason });
      await stop(reason);
      break;
    }
    return { sent };
  }

  /**
   * DG-494: records the Home announcement of `draft` (its `homeUntil` set
   * and checked), for the email `announcementId` or, when null, Home-only,
   * and audits `admin.announcements.home` in the same transaction. Resolves
   * to the Home announcement's id.
   */
  async function markHome(
    tx,
    {
      actor,
      idempotencyKey,
      fingerprint,
      draft,
      announcementId,
      requestId,
      now,
    },
  ) {
    const id = randomUUID();
    const homeUntil = new Date(draft.homeUntil);
    await tx.homeAnnouncements.create({
      id,
      tenantId,
      senderId: actor.id,
      idempotencyKey,
      fingerprint,
      subject: draft.subject,
      body: draft.text,
      homeUntil,
      announcementId,
      now,
    });
    await tx.audit.append({
      actorId: actor.id,
      action: "admin.announcements.home",
      resourceId: tenantId,
      requestId,
      details: {
        homeAnnouncementId: id,
        announcementId,
        homeUntil: homeUntil.toISOString(),
      },
    });
    return id;
  }

  /** The announcement `id` as AnnouncementSummary, after the audit. */
  async function settle(actor, id, action, requestId, sent) {
    return c.store.transaction(async (tx) => {
      await c.authenticate(tx, actor);
      const now = new Date(c.clock());
      await tx.announcements.markSent({ announcementId: id, now });
      if (sent > 0)
        await tx.audit.append({
          actorId: actor.id,
          action,
          resourceId: tenantId,
          requestId,
          details: { announcementId: id, batches: sent },
        });
      const row = await tx.announcements.get({ tenantId, id });
      const batches = await tx.announcements.batches({ ids: [id] });
      return validateManagedModel(
        "AnnouncementSummary",
        announcementSummary(row, batches, { actorId: actor.id, now: +now }),
      );
    });
  }

  return {
    /** Raises `not-found` unless the actor is an administrator now. */
    async gate({ actor }) {
      await c.store.read((tx) => administrator(tx, actor));
    },

    /** GET /api/v1/admin/announcements: AnnouncementOverview. */
    async overview({ actor }) {
      const notes = await releases();
      return c.store.read(async (tx) => {
        const state = await administrator(tx, actor);
        const rows = await tx.announcements.list({
          tenantId,
          limit: ANNOUNCEMENT_LIMITS.history,
        });
        const batches = await tx.announcements.batches({
          ids: rows.map((row) => row.id),
        });
        const now = +state.now;
        return validateManagedModel("AnnouncementOverview", {
          recipients: await tx.announcements.recipientCount({
            tenantId,
            senderId: actor.id,
          }),
          email: canSendMail(port, { bulk: true }) && Boolean(config.origin),
          releases: notes.map((note) => ({
            version: note.version,
            date: note.date ?? null,
            title: note.title,
          })),
          announcements: rows.map((row) =>
            announcementSummary(
              row,
              batches.filter((batch) => batch.announcementId === row.id),
              { actorId: actor.id, now },
            ),
          ),
        });
      });
    },

    /**
     * POST /api/v1/admin/announcements/preview (AnnouncementDraft):
     * AnnouncementPreview, the email exactly as it would be sent, with its
     * inline images as data: URIs so a sandboxed frame shows it.
     */
    async preview({ actor, input }) {
      const draft = announcementDraft(input);
      const notes = await release(draft.releaseVersion);
      const facts = await c.store.read(async (tx) => {
        await administrator(tx, actor);
        return {
          senderName: await senderName(tx, actor),
          recipients: await tx.announcements.recipientCount({
            tenantId,
            senderId: actor.id,
          }),
          tested: await tx.announcementTests.tested({
            tenantId,
            senderId: actor.id,
            fingerprint: announcementFingerprint(draft),
          }),
        };
      });
      if (!config.origin) throw new StoreError("unavailable");
      const message = email(draft, notes, facts.senderName);
      // One pass over whole ids: one content id is the start of another
      // (a logo "x" and its dark twin "x-dark").
      const images = new Map(
        message.attachments.map((image) => [image.contentId, image]),
      );
      const html = message.html.replace(/cid:([A-Za-z0-9._-]+)/g, (ref, id) => {
        const image = images.get(id);
        return image
          ? `data:${image.contentType};base64,${image.contentBytes}`
          : ref;
      });
      return validateManagedModel("AnnouncementPreview", {
        subject: message.subject,
        html,
        recipients: facts.recipients,
        tested: facts.tested,
        releaseDetail: message.releaseDetail,
      });
    },

    /**
     * POST /api/v1/admin/announcements/test (AnnouncementDraft):
     * AnnouncementTestResult. Sends the draft, its subject prefixed
     * "[Test] ", to the administrator's own address only, at most
     * ANNOUNCEMENT_LIMITS.tests per hour (429 after). `consent-required` /
     * `directory-sign-in-required` are the errors (403); every other
     * outcome is the result's status.
     */
    async sendTest({ actor, input, requestId }) {
      const draft = announcementDraft(input);
      const notes = await release(draft.releaseVersion);
      const mail = mailer();
      const fingerprint = announcementFingerprint(draft);
      const id = randomUUID();
      const started = await c.store.transaction(async (tx) => {
        await administrator(tx, actor, { effect: "mutation" });
        await tx.announcements.lock({ tenantId, scope: actor.id });
        const now = new Date(c.clock());
        const used = await tx.announcementTests.countSince({
          tenantId,
          senderId: actor.id,
          since: new Date(+now - ANNOUNCEMENT_LIMITS.testWindowMs),
        });
        if (used >= ANNOUNCEMENT_LIMITS.tests)
          throw new StoreError("capacity-exceeded");
        const name = await senderName(tx, actor);
        await tx.announcementTests.create({
          id,
          tenantId,
          senderId: actor.id,
          fingerprint,
          now,
        });
        return { name, remaining: ANNOUNCEMENT_LIMITS.tests - used - 1 };
      });
      const end = (status) =>
        c.store.transaction(async (tx) => {
          await c.authenticate(tx, actor);
          await tx.announcementTests.finish({ id, status });
          if (status === "sent")
            await tx.audit.append({
              actorId: actor.id,
              action: "admin.announcements.test",
              resourceId: tenantId,
              requestId,
              details: { fingerprint },
            });
        });
      const message = email(draft, notes, started.name, true);
      let outcome;
      try {
        outcome = await sendThroughMail(mail, {
          from: senderFor(mail, actor.id),
          to: { sender: true },
          bcc: [],
          message,
        });
      } catch (error) {
        if (
          error?.code === "consent-required" ||
          directorySignInRequired(error)
        ) {
          await end("failed");
          throw error;
        }
        outcome = { status: "uncertain" };
      }
      const status =
        outcome?.status === "sent"
          ? "sent"
          : outcome?.status === "uncertain"
            ? "uncertain"
            : "failed";
      await end(status);
      return validateManagedModel("AnnouncementTestResult", {
        status,
        reason:
          status === "failed"
            ? STOPPING.has(outcome?.status)
              ? outcome.status
              : "unavailable"
            : null,
        tested: status === "sent",
        remaining: started.remaining,
      });
    },

    /**
     * POST /api/v1/admin/announcements (AnnouncementDraft, Idempotency-Key
     * required): AnnouncementSummary. Records the announcement and its
     * batches, then sends them. The same key with the same draft answers
     * the same announcement (and sends what is still pending or failed);
     * the same key with another draft is 409 `idempotency-conflict`; the
     * same draft sent within ANNOUNCEMENT_LIMITS.duplicateWindowMs under
     * another key is 409 `announcement-duplicate`. Audited
     * `admin.announcements.send` once a batch left. DG-494: a draft with
     * `homeUntil` also records a Home announcement naming this one, shown on
     * Home until then (audited `admin.announcements.home`); the same key
     * with another `homeUntil`, or a Home-only save's key, is
     * `idempotency-conflict`.
     */
    async send({ actor, input, idempotencyKey, requestId }) {
      const draft = announcementDraft(input);
      const notes = await release(draft.releaseVersion);
      mailer();
      const fingerprint = announcementFingerprint(draft);
      const created = await c.store.transaction(async (tx) => {
        await administrator(tx, actor, { effect: "mutation" });
        await tx.announcements.lock({ tenantId, scope: tenantId });
        const now = new Date(c.clock());
        const name = await senderName(tx, actor);
        const existing = await tx.announcements.findByKey({
          senderId: actor.id,
          idempotencyKey,
        });
        // DG-494: the key's Home row, if any (a marked email's, or a
        // Home-only save's, which makes this key another kind).
        const marked = await tx.homeAnnouncements.findByKey({
          senderId: actor.id,
          idempotencyKey,
        });
        if (existing || marked) {
          if (
            !existing ||
            (marked && marked.announcementId !== existing.id) ||
            !sameAnnouncement(
              {
                fingerprint: existing.fingerprint,
                homeUntil: marked?.homeUntil ?? null,
              },
              draft,
              fingerprint,
            )
          )
            throw refusal("conflict", "idempotency-conflict");
          return { id: existing.id, name, replay: true };
        }
        homeWindow(draft.homeUntil, +now);
        const recent = await tx.announcements.findRecent({
          tenantId,
          fingerprint,
          since: new Date(+now - ANNOUNCEMENT_LIMITS.duplicateWindowMs),
        });
        if (recent) throw refusal("conflict", "announcement-duplicate");
        const others = await tx.announcements.recipientIds({
          tenantId,
          senderId: actor.id,
        });
        const id = randomUUID();
        await tx.announcements.create({
          id,
          tenantId,
          senderId: actor.id,
          idempotencyKey,
          fingerprint,
          subject: draft.subject,
          body: draft.text,
          releaseVersion: draft.releaseVersion,
          recipientCount: others.length + 1,
          batches: announcementBatches(others),
          now,
        });
        if (draft.homeUntil !== null)
          await markHome(tx, {
            actor,
            idempotencyKey,
            fingerprint,
            draft,
            announcementId: id,
            requestId,
            now,
          });
        return { id, name, replay: false };
      });
      const message = email(draft, notes, created.name);
      const { sent } = await deliver(
        actor,
        created.id,
        created.replay ? ["pending", "failed"] : ["pending"],
        message,
      );
      return settle(
        actor,
        created.id,
        "admin.announcements.send",
        requestId,
        sent,
      );
    },

    /**
     * POST /api/v1/admin/announcements/{announcementId}/retry:
     * AnnouncementSummary. Sends the announcement's failed (and still
     * pending) batches again, rebuilt from what was stored; never a batch
     * that was sent or is uncertain. Only its sender may (409
     * `announcement-sender` for another administrator: the email leaves
     * from the sender's mailbox).
     */
    async retry({ actor, id, requestId }) {
      const row = await c.store.read(async (tx) => {
        await administrator(tx, actor, { effect: "mutation" });
        const found = await tx.announcements.get({ tenantId, id });
        if (!found) throw new StoreError("not-found");
        if (found.senderId !== actor.id)
          throw refusal("conflict", "announcement-sender");
        return found;
      });
      const draft = {
        subject: row.subject,
        text: row.body,
        releaseVersion: row.releaseVersion,
      };
      const notes = await release(draft.releaseVersion).catch((error) => {
        // A release whose notes left the list is sent without them.
        if (error?.code === "invalid-input") return null;
        throw error;
      });
      const message = email(draft, notes, row.senderName);
      const { sent } = await deliver(actor, id, ["pending", "failed"], message);
      return settle(actor, id, "admin.announcements.retry", requestId, sent);
    },

    /**
     * DG-494, POST /api/v1/admin/announcements/home (AnnouncementDraft with
     * `homeUntil` required, Idempotency-Key required): records a Home-only
     * announcement, shown on Home until `homeUntil`, and sends nothing, so it
     * works on every server, email on or off. It is a Home announcement
     * only (no announcement row, no batches), so the history, the duplicate
     * check and the retry never see it. Resolves to `{id, subject,
     * homeUntil, createdAt}`. The same key with the same draft answers the
     * same announcement; with another draft (or an emailed announcement's
     * key) 409 `idempotency-conflict`. Audited `admin.announcements.home`.
     */
    async saveHome({ actor, input, idempotencyKey, requestId }) {
      const draft = announcementDraft(input);
      if (draft.homeUntil === null) throw new StoreError("invalid-input");
      await release(draft.releaseVersion);
      const fingerprint = announcementFingerprint(draft);
      const row = await c.store.transaction(async (tx) => {
        await administrator(tx, actor, { effect: "mutation" });
        await tx.announcements.lock({ tenantId, scope: tenantId });
        const now = new Date(c.clock());
        // The same key on an email (marked or not) is another kind.
        const keyedEmail = await tx.announcements.findByKey({
          senderId: actor.id,
          idempotencyKey,
        });
        const existing = await tx.homeAnnouncements.findByKey({
          senderId: actor.id,
          idempotencyKey,
        });
        if (keyedEmail || existing) {
          if (
            keyedEmail ||
            existing.announcementId !== null ||
            !sameAnnouncement(existing, draft, fingerprint)
          )
            throw refusal("conflict", "idempotency-conflict");
          return existing;
        }
        homeWindow(draft.homeUntil, +now);
        const id = await markHome(tx, {
          actor,
          idempotencyKey,
          fingerprint,
          draft,
          announcementId: null,
          requestId,
          now,
        });
        return tx.homeAnnouncements.get({ tenantId, id });
      });
      return {
        id: row.id,
        subject: row.subject,
        homeUntil: row.homeUntil,
        createdAt: row.createdAt,
      };
    },

    /**
     * DG-494, GET /api/v1/home/announcement: `{announcement}`, the
     * announcement Home shows the signed-in person (browser session only;
     * an API key is 404): the tenant's newest marked for Home whose "show on
     * Home until" is still ahead, as `{id, text, subject, blocks}` (`text`
     * the subject's first sentence, `blocks` its text as
     * announcementBlocks gives it), or null when there is none or this
     * person dismissed it.
     */
    async home({ actor }) {
      homeActor(actor, false);
      return c.store.read(async (tx) => {
        const state = await c.authenticate(tx, actor);
        const found = await tx.homeAnnouncements.current({
          tenantId,
          subjectId: actor.id,
          now: new Date(state.now),
        });
        if (!found || found.dismissed) return { announcement: null };
        return {
          announcement: {
            id: found.id,
            text: announcementSentence(found.subject),
            subject: found.subject,
            blocks: announcementBlocks(found.body),
          },
        };
      });
    },

    /**
     * DG-494, POST /api/v1/home/announcement/{announcementId}/dismiss: this
     * person no longer sees announcement `id` on Home (browser session
     * only). Repeating it changes nothing; an announcement never marked for
     * Home is not-found.
     */
    async dismissHome({ actor, id }) {
      homeActor(actor, false);
      await c.store.transaction(async (tx) => {
        await c.authenticate(tx, actor);
        const done = await tx.homeAnnouncements.dismiss({
          tenantId,
          subjectId: actor.id,
          id,
        });
        if (!done) throw new StoreError("not-found");
      });
    },
  };
}
