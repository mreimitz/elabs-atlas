import { createHash, randomUUID } from "node:crypto";
import { StoreError } from "./store-errors.mjs";
import {
  canSendMail,
  mailOf,
  mailOff,
  senderFor,
  sendThroughMail,
} from "./mail.mjs";
import { exceedsJsonDepth } from "./routes/body.mjs";
import { createServiceContext, validateRequest } from "./service-context.mjs";
import { directorySignInRequired } from "./identity-errors.mjs";
import {
  createAdministratorAuthority,
  loadAdministrationFacts,
  requireUuid,
} from "./facts.mjs";
import { evaluateAdministration } from "./policy.mjs";
import { validateManagedModel } from "./projections.mjs";
import { createFeedbackTokenSeal } from "./token-seal.mjs";
import {
  FEEDBACK_BRANCH,
  FEEDBACK_LABEL,
  GITHUB_TIMEOUTS,
  GitHubError,
  KIND_LABELS,
  validRepository,
} from "./feedback-github.mjs";
import { fixNoticeEmail } from "./atlas-email.mjs";
import { createInvitationEmailLimit } from "./invitation-email.mjs";
import { recordFeedbackFixed } from "./notification-services.mjs";

/**
 * DG-308 user feedback: a signed-in person's marked-up screenshot, kept in
 * Atlas and filed as one GitHub issue in the repository an administrator
 * configured (owner decisions 2026-11-01; docs/managed-platform-contract.md,
 * User feedback).
 *
 * - `submit` validates the submission and the PNG, then in one write
 *   transaction: authenticates, serializes the person's submissions, answers
 *   a repeated `Idempotency-Key` with the row it made (409 for a different
 *   request under the same key), enforces 10 per person per rolling hour
 *   (`capacity-exceeded`, 429), stores the row and its screenshot and
 *   audits `feedback.submit`. Filing starts after the commit.
 * - `mine` lists the person's newest 100 and refreshes, best effort, the
 *   GitHub state of up to five filed items last checked over 10 minutes ago
 *   (3 seconds each, in parallel). A GitHub failure never fails the list.
 * - `screenshot` answers the PNG to its submitter or an administrator, and
 *   `not-found` to everyone else.
 * - The administrator operations (`admin.feedback.manage`, untargeted)
 *   authorize again in their own transaction: every submission paged,
 *   resend, the settings and their connection test.
 *
 * DG-309 fixes announced (release notes `fixedFeedback`):
 *
 * - `announceRelease({version, ids})` runs once per server start of a named
 *   release (composition `announceFeedbackFixes`): it marks the named
 *   submissions fixed in that release, each at most once, and writes one
 *   `feedback-fixed` inbox entry per submitter, in one transaction.
 * - `fixNotices` lists the releases whose fix notice emails wait;
 *   `sendFixNotices` emails each submitter of one release once, from the
 *   pressing administrator's mailbox (delegated Mail.Send, as invitations;
 *   see there).
 *
 * The GitHub token is sealed (`createFeedbackTokenSeal`) before it is
 * stored and opened only inside the filing worker and the settings test.
 * It is never returned, logged or audited; the settings show its last four
 * characters only.
 */
export const FEEDBACK_ACTION = "admin.feedback.manage";
export const FEEDBACK_LIMITS = Object.freeze({
  pngBytes: 5 * 1024 * 1024,
  perHour: 10,
  mine: 100,
  refreshAfterMs: 10 * 60 * 1000,
  refreshBatch: 5,
  refreshTimeoutMs: GITHUB_TIMEOUTS.status,
  /** GitHub refuses an issue body over 65,536 characters. */
  bodyChars: 60000,
});
/** Filing retries: 1, 2, 4 … minutes, at most 6 hours apart, 12 attempts. */
export const FEEDBACK_RETRY = Object.freeze({
  firstMs: 60 * 1000,
  maxMs: 6 * 60 * 60 * 1000,
  attempts: 12,
});
export const NOT_CONFIGURED = "No repository and token are set.";
/**
 * DG-309: at most `releaseItems` submissions per release note, `releases`
 * releases listed with notices to send, `people` emailed per press.
 */
export const FIX_LIMITS = Object.freeze({
  releaseItems: 1000,
  releases: 20,
  people: 100,
});
const FIX_VERSION = /^[a-zA-Z0-9._+-]{1,128}$/;
// Directory `sendMail` outcomes other than `sent` (directory.mjs).
const FIX_MAIL_OUTCOMES = new Set([
  "unknown",
  "ineligible",
  "no-address",
  "refused",
  "unavailable",
  "uncertain",
]);
const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const PNG_END = Buffer.from([0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130]);
const TOKEN = /^[\x21-\x7e]{8,255}$/;
/** Whether `text` holds a C0/C1 control character (`allowed`: exceptions). */
function hasControl(text, allowed = "") {
  for (const char of text) {
    const code = char.codePointAt(0);
    if (
      (code < 0x20 || (code >= 0x7f && code <= 0x9f)) &&
      !allowed.includes(char)
    )
      return true;
  }
  return false;
}
const CONTROL = { test: (text) => hasControl(text) };
const COMMENT_CONTROL = { test: (text) => hasControl(text, "\n\t") };
const SHAPE_NAMES = Object.freeze({ box: "Box", arrow: "Arrow", pen: "Pen" });

/**
 * Whether `bytes` is a PNG: the signature, an IHDR chunk with a width and a
 * height of 1 to 32,768, and the IEND chunk at the end. Nothing is decoded.
 */
export function isPng(bytes) {
  if (!Buffer.isBuffer(bytes) || bytes.length < 57) return false;
  if (!bytes.subarray(0, 8).equals(PNG_SIGNATURE)) return false;
  if (
    bytes.readUInt32BE(8) !== 13 ||
    bytes.toString("latin1", 12, 16) !== "IHDR"
  )
    return false;
  const width = bytes.readUInt32BE(16),
    height = bytes.readUInt32BE(20);
  if (width < 1 || height < 1 || width > 32768 || height > 32768) return false;
  return bytes.subarray(bytes.length - 12).equals(PNG_END);
}

/** `@` followed by a zero-width space, so GitHub never mentions anyone. */
export function neutralizeMentions(text) {
  return String(text).replaceAll("@", "@\u200b");
}
/** User text as a Markdown block quote, every line quoted, mentions neutralized. */
export function quoteText(text) {
  return neutralizeMentions(text)
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => (line ? `> ${line}` : ">"))
    .join("\n");
}
/** A one-line value as an inline code span (no mention, link or markup). */
function codeSpan(value) {
  const flat = neutralizeMentions(String(value))
    .replace(/[\r\n\t]+/g, " ")
    .replaceAll("`", "'")
    .slice(0, 2048);
  return `\`${flat || " "}\``;
}
const clip = (text, max) =>
  text.length <= max ? text : `${text.slice(0, Math.max(0, max - 1))}…`;

/** The hidden marker an issue body carries to find a lost answer. */
export const issueMarker = (id) => `<!-- atlas-feedback:${id} -->`;
/** The repository path of a submission's screenshot. */
export function screenshotPath(row) {
  const at = new Date(row.createdAt);
  const month = String(at.getUTCMonth() + 1).padStart(2, "0");
  return `feedback/${at.getUTCFullYear()}/${month}/${row.id}.png`;
}
/** The issue title: the person's title with mentions neutralized. */
export function issueTitle(row) {
  return neutralizeMentions(row.title.replace(/\s+/g, " ").trim());
}
/**
 * The issue body: who sent what from where, the inline screenshot and the
 * numbered mark comments. Every piece of user text is quoted or a code
 * span with `@` neutralized; the submitter is named by display name only.
 */
export function issueBody(row, { repository, path }) {
  const context = row.context ?? {};
  const viewport = context.viewport ?? {};
  const kind = row.kind === "bug" ? "Bug" : "Feature request";
  const share = Math.floor(
    (FEEDBACK_LIMITS.bodyChars - 4000) / Math.max(1, row.marks.length),
  );
  const marks = row.marks.map(
    (mark) =>
      `**${mark.number}. ${SHAPE_NAMES[mark.shape] ?? "Mark"}**\n\n${quoteText(clip(mark.comment, Math.min(4000, share)))}`,
  );
  const lines = [
    issueMarker(row.id),
    `**${kind}** sent from Atlas by ${codeSpan(row.submitterName || "someone")}`,
    "",
    quoteText(row.title),
    "",
    ...(context.feedbackDescription
      ? ["### Description", "", quoteText(context.feedbackDescription), ""]
      : []),
    `![Screenshot](https://github.com/${repository}/blob/${FEEDBACK_BRANCH}/${path}?raw=true)`,
    "",
    "### Marks",
    "",
    marks.length ? marks.join("\n\n") : "_No marks._",
    "",
    "### Where",
    "",
    `- Page: ${codeSpan(context.url ?? "")}`,
    `- Document: ${context.documentTitle ? codeSpan(context.documentTitle) : "_none_"}`,
    `- Atlas version: ${context.releaseVersion ? codeSpan(context.releaseVersion) : "_unknown_"}`,
    `- Browser: ${codeSpan(context.userAgent ?? "")}`,
    `- Viewport: ${codeSpan(`${viewport.width ?? "?"} x ${viewport.height ?? "?"} at ${context.devicePixelRatio ?? "?"}x`)}`,
    `- Theme: ${codeSpan(context.theme ?? "")}`,
    `- Feedback ID: ${codeSpan(row.id)}`,
  ];
  const body = lines.join("\n");
  return body.length <= FEEDBACK_LIMITS.bodyChars
    ? body
    : `${body.slice(0, FEEDBACK_LIMITS.bodyChars - 60)}\n\n_(Shortened; the full text is in Atlas.)_`;
}

/** The next automatic attempt after `attempts` failed ones, or null. */
export function nextAttempt(now, attempts) {
  if (attempts >= FEEDBACK_RETRY.attempts) return null;
  const wait = Math.min(
    FEEDBACK_RETRY.firstMs * 2 ** Math.max(0, attempts - 1),
    FEEDBACK_RETRY.maxMs,
  );
  return new Date(now + wait);
}

/** Strong ETag of the tenant's feedback settings (`version` "0": none saved). */
export function feedbackSettingsEtag({ tenantId, version }) {
  requireUuid(tenantId);
  if (typeof version !== "string" || !/^(0|[1-9][0-9]{0,18})$/.test(version))
    throw new StoreError("invalid-input");
  return `"${createHash("sha256")
    .update(
      JSON.stringify(["atlas.feedback-settings.etag.v1", tenantId, version]),
    )
    .digest("base64url")}"`;
}

const canonical = (value) =>
  value && typeof value === "object"
    ? Array.isArray(value)
      ? `[${value.map(canonical).join(",")}]`
      : `{${Object.keys(value)
          .sort()
          .map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`)
          .join(",")}}`
    : JSON.stringify(value);

/** The submission (`FeedbackSubmission`) with the checks a schema cannot make. */
export function parseSubmission(text) {
  if (typeof text !== "string") throw new StoreError("invalid-input");
  // The API's nesting limit (DG-64), on the text before JSON.parse.
  if (exceedsJsonDepth(text)) throw new StoreError("invalid-input");
  let input;
  try {
    input = JSON.parse(text);
  } catch {
    throw new StoreError("invalid-input");
  }
  validateRequest("FeedbackSubmission", input);
  const line = (value) =>
    typeof value === "string" &&
    value.isWellFormed() &&
    !CONTROL.test(value) &&
    value.trim().length > 0;
  const { context } = input;
  let url;
  try {
    url = new URL(context.url);
  } catch {
    throw new StoreError("invalid-input");
  }
  if (
    !line(input.title) ||
    (input.description !== undefined &&
      (!input.description.isWellFormed() ||
        COMMENT_CONTROL.test(input.description))) ||
    !["http:", "https:"].includes(url.protocol) ||
    url.username ||
    url.password ||
    input.marks.some(
      (mark, index) =>
        mark.number !== index + 1 ||
        !mark.comment.isWellFormed() ||
        COMMENT_CONTROL.test(mark.comment) ||
        !mark.comment.trim().length,
    ) ||
    [context.route, context.userAgent].some(
      (value) => !value.isWellFormed() || CONTROL.test(value),
    ) ||
    (context.documentTitle !== null && !line(context.documentTitle)) ||
    (context.documentId !== null &&
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(
        context.documentId,
      ))
  )
    throw new StoreError("invalid-input");
  return input;
}

function project(row, { admin = false } = {}) {
  return validateManagedModel("Feedback", {
    id: row.id,
    kind: row.kind,
    title: row.title,
    description: row.context.feedbackDescription ?? "",
    status: row.status,
    issueNumber: row.issueNumber,
    issueUrl: row.issueUrl,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    submitter: { id: row.submitterId, displayName: row.submitterName ?? "" },
    page: {
      url: row.context.url,
      documentTitle: row.context.documentTitle ?? null,
    },
    marks: row.marks.map(({ number, shape, comment }) => ({
      number,
      shape,
      comment,
    })),
    lastError: admin ? (row.lastError ?? null) : null,
    fixedInVersion: row.fixedInVersion ?? null,
  });
}

export function createFeedbackServices(config) {
  const c = config.context ?? createServiceContext(config);
  const tenantId = c.settings.tenantId;
  const github = config.github;
  if (!config.keys)
    throw new Error("Feedback requires the deployment keyring.");
  const seal = createFeedbackTokenSeal(config.keys);
  const log = typeof config.logger === "function" ? config.logger : () => {};
  const administrators = createAdministratorAuthority({
    tenantId,
    groupEvidence: config.administratorEvidence,
  });
  let worker = null;
  const kick = () => worker?.kick() ?? Promise.resolve();
  // DG-309: the fix notice email shares the invitation email limit when the
  // composition passes it (`emailLimit`).
  const emailLimit =
    config.emailLimit ?? createInvitationEmailLimit({ clock: c.clock });

  /** DG-309: the release announcement and the fix notice email. */
  function fixServices() {
    async function pending(tx, version) {
      const found = await tx.feedback.pendingFixNotices({
        tenantId,
        limit: 100,
      });
      return found.find((release) => release.version === version)?.people ?? 0;
    }
    const claim = (actor, ids, at) =>
      c.store.transaction(async (tx) => {
        await c.authenticate(tx, actor, { effect: "mutation" });
        return tx.feedback.claimFixEmail({
          tenantId,
          ids,
          actorId: actor.id,
          at,
        });
      });
    const giveBack = (actor, ids, at) =>
      c.store.transaction((tx) =>
        tx.feedback.releaseFixEmail({ tenantId, ids, actorId: actor.id, at }),
      );

    return {
      /**
       * Marks the submissions `ids` (a release note's `fixedFeedback`) fixed
       * in release `version` and tells each submitter in the inbox. Already
       * marked rows and unknown ids change nothing, so a second start of the
       * same release adds nothing. Resolves to `{marked, notified}`.
       */
      async announceRelease({ version, ids }) {
        if (typeof version !== "string" || !FIX_VERSION.test(version))
          throw new StoreError("invalid-input");
        if (!Array.isArray(ids) || ids.length > FIX_LIMITS.releaseItems)
          throw new StoreError("invalid-input");
        for (const id of ids) requireUuid(id);
        if (!ids.length) return { marked: 0, notified: 0 };
        return c.store.transaction(async (tx) => {
          const marked = await tx.feedback.markFixed({
            tenantId,
            ids,
            version,
            now: new Date(c.clock()),
          });
          const notified = await recordFeedbackFixed(tx, {
            recipients: marked.map((row) => row.submitterId),
            version,
          });
          return { marked: marked.length, notified };
        });
      },

      /** GET /api/v1/admin/feedback-fix-notices: FeedbackFixNotices. */
      async fixNotices({ actor }) {
        return c.store.read(async (tx) => {
          await administrator(tx, actor);
          return validateManagedModel("FeedbackFixNotices", {
            releases: await tx.feedback.pendingFixNotices({
              tenantId,
              limit: FIX_LIMITS.releases,
            }),
          });
        });
      },

      /**
       * POST /api/v1/admin/feedback-fix-notices `{version}`:
       * FeedbackFixNoticeResult. For each person (at most FIX_LIMITS.people
       * per press) whose submissions `version` fixed and whose notice was
       * not sent: reserve one email on the invitation limit (stop when it is
       * reached), claim their rows (recorded as emailed by this
       * administrator now; nothing left to claim, because another
       * administrator did, is a skip), send one email listing them from the
       * administrator's mailbox. A claim is given back only when the email
       * certainly did not leave: a refused, unknown, ineligible or
       * address-less person is skipped, an outage stops the press. An
       * uncertain outcome or a failed call keeps the claim (never sent
       * twice), counts as skipped and stops the press. `consent-required` or
       * `directory-sign-in-required` before anything was sent is the error
       * (403, as invitations); after, it stops the press. Audited
       * `admin.feedback.fix-notices` once something was sent.
       */
      async sendFixNotices({ actor, input, requestId }) {
        validateRequest("FeedbackFixNoticeRequest", input);
        const version = input.version;
        const target = await c.store.read(async (tx) => {
          await administrator(tx, actor, { effect: "mutation" });
          const sender = await tx.readModels.subjects.get({
            tenantId,
            id: actor.id,
          });
          if (!sender) throw new StoreError("not-found");
          return {
            senderName: sender.displayName,
            people: await tx.feedback.fixNoticeRecipients({
              tenantId,
              version,
              limit: FIX_LIMITS.people,
            }),
          };
        });
        // DG-403: the mail port (mail.mjs); without one, today's Graph
        // send through the directory.
        const mailer = mailOf(config);
        // DG-403 B2 (contract E1 criterion 3): with `ATLAS_MAIL=none`
        // nothing is sent, claimed, limited or audited; the submitters
        // already have their in-app "Fixed in" entry, and the answer says
        // email is off.
        if (mailOff(mailer))
          return validateManagedModel("FeedbackFixNoticeResult", {
            version,
            sent: 0,
            skipped: 0,
            remaining: await c.store.read((tx) => pending(tx, version)),
            email: "off",
          });
        if (!canSendMail(mailer) || !config.origin)
          throw new StoreError("unavailable");
        let sent = 0,
          skipped = 0;
        for (const recipient of target.people) {
          if (recipient.suspended || !recipient.objectId) {
            skipped += 1;
            continue;
          }
          const release = emailLimit.reserve({
            administrator: actor.id,
            invitee: `feedback-fix:${version}:${recipient.subjectId}`,
          });
          if (!release) break;
          const at = new Date(c.clock());
          const ids = await claim(
            actor,
            recipient.items.map((item) => item.id),
            at,
          );
          if (!ids.length) {
            release();
            skipped += 1;
            continue;
          }
          const titles = recipient.items
            .filter((item) => ids.includes(item.id))
            .map((item) => item.title);
          let message;
          try {
            message = fixNoticeEmail({
              senderName: target.senderName,
              version,
              titles,
              origin: config.origin,
            });
          } catch (error) {
            await giveBack(actor, ids, at);
            release();
            if (sent === 0)
              throw new StoreError("unavailable", { cause: error });
            break;
          }
          let outcome;
          try {
            outcome = await sendThroughMail(mailer, {
              from: senderFor(mailer, actor.id),
              to: { objectId: recipient.objectId },
              message,
            });
          } catch (error) {
            if (
              error?.code === "consent-required" ||
              directorySignInRequired(error)
            ) {
              await giveBack(actor, ids, at);
              release();
              if (sent === 0) throw error;
              break;
            }
            // Unknown whether it left: the claim and the reservation stay.
            log({ event: "feedback-fix-notice-uncertain" });
            skipped += 1;
            break;
          }
          if (outcome?.status === "sent") {
            sent += 1;
            continue;
          }
          const status = FIX_MAIL_OUTCOMES.has(outcome?.status)
            ? outcome.status
            : "invalid";
          if (status === "uncertain") {
            log({ event: "feedback-fix-notice-uncertain" });
            skipped += 1;
            break;
          }
          await giveBack(actor, ids, at);
          release();
          if (status === "unavailable" || status === "invalid") {
            if (sent === 0) throw new StoreError("unavailable");
            break;
          }
          skipped += 1;
        }
        // The audit write is gated like every write; if the administrator
        // lost access while Graph was sending, the press fails here although
        // the emails left (they stay in the sender's Sent Items and the rows
        // stay recorded as emailed).
        const remaining = await c.store.transaction(async (tx) => {
          if (sent > 0) {
            await c.authenticate(tx, actor);
            await tx.audit.append({
              actorId: actor.id,
              action: "admin.feedback.fix-notices",
              resourceId: tenantId,
              requestId,
              details: { version, sent, skipped },
            });
          }
          return pending(tx, version);
        });
        return validateManagedModel("FeedbackFixNoticeResult", {
          version,
          sent,
          skipped,
          remaining,
        });
      },
    };
  }

  /**
   * Current administrator evidence for `admin.feedback.manage`, else
   * not-found. `options` go to `authenticate` (`{effect: "mutation"}` for an
   * operation with an effect outside the database, refused during the
   * directory-outage grace).
   */
  async function administrator(tx, actor, options) {
    const state = await c.authenticate(tx, actor, options);
    const facts = await loadAdministrationFacts(tx, {
      tenantId,
      actor,
      now: state.now,
      action: FEEDBACK_ACTION,
      authority: administrators,
      readBudget: state.readBudget,
      subjectId: null,
      countAdministrators: false,
    });
    const decision = evaluateAdministration({
      actor,
      action: FEEDBACK_ACTION,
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

  /** `{repository, token}` when filing is configured, else null. */
  function credentials(settings) {
    if (!settings?.repository || !settings.sealedToken) return null;
    const token = seal.open({ tenantId, sealed: settings.sealedToken });
    return token ? { repository: settings.repository, token } : null;
  }

  function settingsView(settings) {
    const version = settings?.version ?? "0";
    return {
      value: validateManagedModel("FeedbackSettings", {
        repository: settings?.repository ?? null,
        tokenSet: Boolean(settings?.sealedToken),
        tokenHint: settings?.tokenHint ? `…${settings.tokenHint}` : null,
        updatedAt: settings?.updatedAt ?? null,
        updatedBy: settings?.updatedBy
          ? {
              id: settings.updatedBy,
              displayName: settings.updatedByName ?? "",
            }
          : null,
      }),
      etag: feedbackSettingsEtag({ tenantId, version }),
    };
  }

  /** Best-effort GitHub state of filed items last checked long enough ago. */
  async function refresh(rows) {
    if (!github) return rows;
    try {
      const now = c.clock();
      const due = rows
        .filter(
          (row) =>
            row.issueNumber !== null &&
            (row.githubCheckedAt === null ||
              now - Date.parse(row.githubCheckedAt) >
                FEEDBACK_LIMITS.refreshAfterMs),
        )
        .slice(0, FEEDBACK_LIMITS.refreshBatch);
      if (!due.length) return rows;
      const settings = await c.store.read((tx) =>
        tx.feedbackSettings.get({ tenantId }),
      );
      const access = credentials(settings);
      if (!access) return rows;
      const results = await Promise.allSettled(
        due
          .filter((row) => row.repository === access.repository)
          .map(async (row) => ({
            id: row.id,
            state: await github.issueState({
              ...access,
              number: row.issueNumber,
              timeout: FEEDBACK_LIMITS.refreshTimeoutMs,
            }),
          })),
      );
      const states = new Map(
        results
          .filter((result) => result.status === "fulfilled")
          .map((result) => [result.value.id, result.value.state]),
      );
      if (!states.size) return rows;
      const at = new Date(c.clock());
      await c.store.transaction(async (tx) => {
        for (const [id, state] of states)
          await tx.feedback.recordState({ id, state, now: at });
      });
      return rows.map((row) =>
        states.has(row.id)
          ? {
              ...row,
              status: states.get(row.id) === "closed" ? "closed" : "filed",
              githubCheckedAt: at.toISOString(),
            }
          : row,
      );
    } catch (error) {
      log({
        event: "feedback-refresh-failed",
        code: error instanceof GitHubError ? error.code : "unavailable",
      });
      return rows;
    }
  }

  const services = {
    /**
     * POST /api/v1/feedback → `{value, created}`. `submission` is the text
     * of the `feedback` part, `bytes` the screenshot.
     */
    async submit({ actor, idempotencyKey, submission, bytes, requestId }) {
      requireUuid(idempotencyKey);
      const input = parseSubmission(submission);
      if (
        !Buffer.isBuffer(bytes) ||
        bytes.length > FEEDBACK_LIMITS.pngBytes ||
        !isPng(bytes)
      )
        throw new StoreError("invalid-input");
      const fingerprint = createHash("sha256")
        .update(canonical(input))
        .update("\n")
        .update(createHash("sha256").update(bytes).digest("hex"))
        .digest("hex");
      const result = await c.store.transaction(async (tx) => {
        const state = await c.authenticate(tx, actor);
        await tx.feedback.lockSubmitter({ submitterId: actor.id });
        const existing = await tx.feedback.findByKey({
          tenantId,
          submitterId: actor.id,
          idempotencyKey,
        });
        if (existing) {
          if (existing.fingerprint !== fingerprint)
            throw new StoreError("conflict");
          return { row: existing, created: false };
        }
        const now = new Date(state.now);
        const recent = await tx.feedback.countSince({
          tenantId,
          submitterId: actor.id,
          since: new Date(state.now - 60 * 60 * 1000),
        });
        if (recent >= FEEDBACK_LIMITS.perHour)
          throw new StoreError("capacity-exceeded");
        const id = randomUUID();
        const row = await tx.feedback.insert({
          id,
          tenantId,
          submitterId: actor.id,
          idempotencyKey,
          fingerprint,
          kind: input.kind,
          title: input.title,
          context: {
            ...input.context,
            feedbackDescription: input.description ?? "",
          },
          marks: input.marks,
          bytes,
          now,
        });
        await tx.audit.append({
          actorId: actor.id,
          action: "feedback.submit",
          resourceId: id,
          requestId,
          details: { kind: input.kind, marks: input.marks.length },
        });
        return { row, created: true };
      });
      // Filing starts after the commit, never inside the request.
      if (result.created) void kick();
      return { value: project(result.row), created: result.created };
    },

    /** GET /api/v1/feedback/mine → `{items}`. */
    async mine({ actor }) {
      const rows = await c.store.read(async (tx) => {
        await c.authenticate(tx, actor);
        return tx.feedback.listMine({
          tenantId,
          submitterId: actor.id,
          limit: FEEDBACK_LIMITS.mine,
        });
      });
      const fresh = await refresh(rows);
      return validateManagedModel("FeedbackList", {
        items: fresh.map((row) => project(row)),
      });
    },

    /** GET /api/v1/feedback/{id}/screenshot → PNG bytes. */
    async screenshot({ actor, id }) {
      requireUuid(id);
      return c.store.read(async (tx) => {
        await c.authenticate(tx, actor);
        const found = await tx.feedback.screenshot({ tenantId, id });
        if (!found) throw new StoreError("not-found");
        if (found.submitterId !== actor.id) await administrator(tx, actor);
        return found.bytes;
      });
    },

    /** Raises `not-found` unless the actor is an administrator now. */
    async authorizeAdministrator({ actor }) {
      await c.store.read((tx) => administrator(tx, actor));
    },

    /**
     * GET /api/v1/admin/feedback page: `{items, nextPosition, exhausted,
     * policyVersion}` for `paginate`.
     */
    async adminList({ actor, position = null, limit = 50 }) {
      if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100)
        throw new StoreError("invalid-input");
      if (
        position !== null &&
        (typeof position !== "object" ||
          typeof position.createdAt !== "string" ||
          !Number.isFinite(Date.parse(position.createdAt)) ||
          typeof position.id !== "string")
      )
        throw new StoreError("invalid-input");
      if (position !== null) requireUuid(position.id);
      return c.store.read(async (tx) => {
        await administrator(tx, actor);
        const rows = await tx.feedback.listAll({ tenantId, position, limit });
        const exhausted = rows.length <= limit;
        const page = rows.slice(0, limit);
        return {
          items: page.map((row) => project(row, { admin: true })),
          nextPosition: exhausted
            ? null
            : { createdAt: page.at(-1).createdAt, id: page.at(-1).id },
          exhausted,
          policyVersion: String(tx.policyEpoch),
        };
      });
    },

    /**
     * POST /api/v1/admin/feedback/{id}/resend → Feedback. An unfiled
     * submission is due at once with a fresh backoff and the worker runs
     * (waited for up to `resendWaitMs`); a filed one is answered unchanged,
     * never filed twice.
     */
    async resend({ actor, id, requestId }) {
      requireUuid(id);
      await c.store.transaction(async (tx) => {
        const state = await administrator(tx, actor);
        const row = await tx.feedback.get({ tenantId, id });
        if (!row) throw new StoreError("not-found");
        if (row.issueNumber === null)
          await tx.feedback.scheduleNow({
            tenantId,
            id,
            now: new Date(state.now),
          });
        await tx.audit.append({
          actorId: actor.id,
          action: "admin.feedback.resend",
          resourceId: id,
          requestId,
          details: { filed: row.issueNumber !== null },
        });
      });
      await Promise.race([
        kick(),
        new Promise((resolve) =>
          setTimeout(resolve, config.resendWaitMs ?? 10_000).unref?.(),
        ),
      ]);
      return c.store.read(async (tx) => {
        await administrator(tx, actor);
        const row = await tx.feedback.get({ tenantId, id });
        if (!row) throw new StoreError("not-found");
        return project(row, { admin: true });
      });
    },

    /** GET /api/v1/admin/feedback-settings → `{value, etag}`. */
    async getSettings({ actor }) {
      return c.store.read(async (tx) => {
        await administrator(tx, actor);
        return settingsView(await tx.feedbackSettings.get({ tenantId }));
      });
    },

    /**
     * PUT /api/v1/admin/feedback-settings (If-Match) `{repository, token?}`:
     * an absent token keeps the stored one, null clears it. When filing is
     * configured afterwards every unfiled submission is due at once.
     */
    async saveSettings({ actor, ifMatch, input, requestId }) {
      if (ifMatch === undefined || ifMatch === null)
        throw new StoreError("precondition-required");
      if (typeof ifMatch !== "string" || !/^"[A-Za-z0-9_-]{43}"$/.test(ifMatch))
        throw new StoreError("invalid-input");
      validateRequest("FeedbackSettingsRequest", input);
      if (input.repository !== null && !validRepository(input.repository))
        throw new StoreError("invalid-input");
      if (
        typeof input.token === "string" &&
        (!TOKEN.test(input.token) || input.token.length < 8)
      )
        throw new StoreError("invalid-input");
      const saved = await c.store.transaction(async (tx) => {
        const state = await administrator(tx, actor);
        const current = await tx.feedbackSettings.get({ tenantId });
        const version = current?.version ?? "0";
        if (ifMatch !== feedbackSettingsEtag({ tenantId, version }))
          throw new StoreError("precondition-failed");
        let sealedToken = current?.sealedToken ?? null,
          tokenHint = current?.tokenHint ?? null,
          tokenChange = "kept";
        if (input.token === null) {
          sealedToken = tokenHint = null;
          tokenChange = "cleared";
        } else if (typeof input.token === "string") {
          sealedToken = seal.seal({ tenantId, token: input.token });
          tokenHint = input.token.slice(-4);
          tokenChange = "set";
        }
        const ok = await tx.feedbackSettings.save({
          tenantId,
          expectedVersion: version,
          repository: input.repository,
          sealedToken,
          tokenHint,
          updatedBy: actor.id,
        });
        if (!ok) throw new StoreError("precondition-failed");
        const configured = Boolean(input.repository && sealedToken);
        if (configured)
          await tx.feedback.scheduleAllNow({
            tenantId,
            now: new Date(state.now),
          });
        await tx.audit.append({
          actorId: actor.id,
          action: "admin.feedback.settings",
          resourceId: tenantId,
          resourceVersion: String(BigInt(version) + 1n),
          requestId,
          details: { repository: input.repository, token: tokenChange },
        });
        return {
          view: settingsView(await tx.feedbackSettings.get({ tenantId })),
          configured,
        };
      });
      if (saved.configured) void kick();
      return saved.view;
    },

    /** POST /api/v1/admin/feedback-settings/test → FeedbackConnectionTest. */
    async testSettings({ actor }) {
      const settings = await c.store.read(async (tx) => {
        await administrator(tx, actor);
        return tx.feedbackSettings.get({ tenantId });
      });
      const access = credentials(settings);
      const result =
        access && github
          ? await github.test(access)
          : {
              ok: false,
              problem: NOT_CONFIGURED,
              canWriteIssues: false,
              canWriteContents: false,
            };
      return validateManagedModel("FeedbackConnectionTest", result);
    },
  };

  Object.assign(services, fixServices());

  if (github) {
    worker = createFeedbackWorker({
      store: c.store,
      tenantId,
      clock: c.clock,
      github,
      open: credentials,
      logger: log,
      ...(config.worker ?? {}),
    });
    services.worker = worker;
  }
  return Object.freeze(services);
}

/**
 * The filing worker: claims due submissions with skip-locked row locks (so
 * replicas never file the same one), files each outside any transaction and
 * records every step as soon as it is known, so a retry after a crash,
 * timeout or lost answer never commits or files twice:
 *
 * 1. `atlas-feedback` exists (created from the default branch head);
 * 2. the PNG is committed at `feedback/YYYY/MM/<id>.png` (an existing file
 *    at that path is this one); its path and repository are stored;
 * 3. the labels `bug`/`enhancement` and `atlas-feedback` exist (created
 *    when missing);
 * 4. the request time is stored, then the issue is created and its number
 *    and URL stored. A retry that finds a request time but no number first
 *    looks for an `atlas-feedback` issue carrying the submission's marker.
 *
 * A failure keeps the row `failed` with a fixed, secret-free `lastError`
 * and schedules the next attempt (`nextAttempt`). Without settings nothing
 * is claimed; rows saved meanwhile are filed once settings appear.
 * `start` runs at once and then every `intervalMs` (unref'd timer);
 * `kick` runs now (a run in progress runs once more after it).
 */
export function createFeedbackWorker({
  store,
  tenantId,
  clock = Date.now,
  github,
  open,
  logger = () => {},
  intervalMs = 60_000,
  batch = 5,
  leaseMs = 5 * 60 * 1000,
  timers = { setInterval, clearInterval },
}) {
  let current = null,
    again = false,
    stopped = false,
    timer = null;
  const log = (event) => {
    try {
      logger(event);
    } catch {
      // Logging never changes filing.
    }
  };

  async function fileOne(row, access) {
    const { repository, token } = access;
    const sameRepository = row.repository === repository;
    if (sameRepository && row.issueRequestedAt && row.issueNumber === null) {
      const found = await github.findIssue({
        repository,
        token,
        marker: issueMarker(row.id),
        since: Date.parse(row.issueRequestedAt) - 5 * 60 * 1000,
      });
      if (found) {
        await store.transaction((tx) =>
          tx.feedback.recordIssue({
            id: row.id,
            number: found.number,
            url: found.url,
            now: new Date(clock()),
          }),
        );
        return;
      }
    }
    let path = sameRepository ? row.screenshotPath : null;
    if (!path) {
      path = screenshotPath(row);
      await github.ensureBranch({ repository, token });
      const bytes = await store.read((tx) =>
        tx.feedback.screenshotBytes({ id: row.id }),
      );
      if (!bytes) throw new GitHubError("unexpected-response");
      await github.putScreenshot({
        repository,
        token,
        path,
        bytes,
        message: `Atlas feedback ${row.id}`,
      });
      await store.transaction((tx) =>
        tx.feedback.recordScreenshot({ id: row.id, repository, path }),
      );
    }
    const labels = [KIND_LABELS[row.kind] ?? "bug", FEEDBACK_LABEL];
    await github.ensureLabels({ repository, token, labels });
    await store.transaction((tx) =>
      tx.feedback.recordIssueRequested({ id: row.id, at: new Date(clock()) }),
    );
    const issue = await github.createIssue({
      repository,
      token,
      title: issueTitle(row),
      body: issueBody(row, { repository, path }),
      labels,
    });
    await store.transaction((tx) =>
      tx.feedback.recordIssue({
        id: row.id,
        number: issue.number,
        url: issue.url,
        now: new Date(clock()),
      }),
    );
    log({ event: "feedback-filed", feedbackId: row.id });
  }

  async function run() {
    // DG-531: before any claim or write, the schema part of /health/ready
    // (store.schemaServableNow). A replica that an upgrade's fence missed,
    // running on a schema this build cannot serve, writes nothing.
    if ((await store.schemaServableNow?.().catch(() => false)) !== true) {
      log({ event: "feedback-worker-skipped", code: "schema-not-servable" });
      return { filed: 0, ready: false };
    }
    const settings = await store.read((tx) =>
      tx.feedbackSettings.get({ tenantId }),
    );
    const access = open(settings);
    if (!access) return { filed: 0, configured: false };
    const now = clock();
    const rows = await store.transaction((tx) =>
      tx.feedback.claimDue({
        tenantId,
        now: new Date(now),
        leaseUntil: new Date(now + leaseMs),
        limit: batch,
      }),
    );
    let filed = 0;
    for (const row of rows) {
      if (stopped) {
        // Give the lease back so the next start files it at once.
        await store.transaction((tx) =>
          tx.feedback.releaseClaim({
            id: row.id,
            attempts: Math.max(0, row.attempts - 1),
          }),
        );
        continue;
      }
      try {
        await fileOne(row, access);
        filed += 1;
      } catch (error) {
        const safe =
          error instanceof GitHubError ? error : new GitHubError("unavailable");
        log({
          event: "feedback-filing-failed",
          feedbackId: row.id,
          code: safe.code,
          ...(safe.status ? { status: safe.status } : {}),
        });
        try {
          await store.transaction((tx) =>
            tx.feedback.recordFailure({
              id: row.id,
              error: safe.message,
              nextAttemptAt: nextAttempt(clock(), row.attempts),
            }),
          );
        } catch {
          // The lease ends and the row is claimed again.
        }
      }
    }
    // A full batch: more may be due.
    if (rows.length === batch && !stopped) again = true;
    return { filed, configured: true };
  }

  function kick() {
    if (stopped) return Promise.resolve();
    if (current) {
      again = true;
      return current;
    }
    current = (async () => {
      do {
        again = false;
        try {
          await run();
        } catch (error) {
          log({
            event: "feedback-worker-failed",
            code: error?.code ?? error?.name ?? "error",
          });
        }
      } while (again && !stopped);
    })().finally(() => {
      current = null;
    });
    return current;
  }

  return Object.freeze({
    kick,
    /** One pass without the timer (tests). */
    runOnce: () => run(),
    start() {
      if (stopped || timer) return;
      timer = timers.setInterval(() => void kick(), intervalMs);
      timer?.unref?.();
      void kick();
    },
    async stop() {
      stopped = true;
      if (timer) timers.clearInterval(timer);
      timer = null;
      await current?.catch(() => {});
    },
  });
}
