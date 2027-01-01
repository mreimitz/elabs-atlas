import { randomUUID } from "node:crypto";
import { StoreError } from "./store-errors.mjs";
import {
  API_KEY_CREDENTIAL,
  createServiceContext,
  requireDecision,
} from "./service-context.mjs";
import {
  draftAccess,
  effectiveDocumentAccess,
  evaluatePolicy,
} from "./policy.mjs";
import { outOfTrash } from "./owned-charts.mjs";
import { requireUuid } from "./facts.mjs";
import { historySchema } from "./repositories/common.mjs";
import { DOCUMENT_BUDGETS } from "./document-references.mjs";
import {
  overrideEngineOf,
  overrideSourceHashes,
} from "./document-overrides.mjs";
import {
  ProjectionValidationError,
  validateManagedModel,
} from "./projections.mjs";
import { commentAccess, threadVisible } from "./comment-policy.mjs";
import { createSourceSelection } from "./source-selection.mjs";
import { inspectProfileDescriptor } from "./profile-descriptor.mjs";
import { firstRelease } from "./project-text.mjs";
import { regroup, templateOf, versionStep } from "./story-templates.mjs";
import { designIdentity } from "./design-resolution.mjs";
import { DESIGN_RECORD_KINDS } from "./repositories/design-records.mjs";
import {
  LAST_CHECK,
  NOT_INELIGIBLE,
} from "./repositories/subject-eligibility.mjs";
import { sendThroughMail } from "./mail.mjs";
import { partChangeDigestEmail, partChangeEmail } from "./atlas-email.mjs";

/**
 * DG-143 step 3: the owner inbox. An entry tells the owner of a document of
 * kind `doc` that a part it uses changed: `part-republished` (the part got a
 * new publication, its first included), `part-withdrawn` (the part went to
 * the trash with a current publication) or, step 9,
 * `override-source-changed` (the new publication changed a source text the
 * document overrides).
 *
 * Writing (`recordPartPublished`, `recordPartWithdrawn`): called once inside
 * the approval or trash transaction, after the publication or the trash is
 * written. Since DG-150 that call only queues the change (one
 * `part_change_notices` row, migration 158) and registers its drain after
 * the commit (`drainPartNotices`), which writes the entries in a transaction
 * of its own that deletes the row; a row left behind is drained by the daily
 * job `part-change-drain`. On a schema without the queue, or a store without
 * `afterCommit`, the entries are written inline as before. Recipients are
 * the owners of the live `doc` documents whose head revision or current
 * publication pins the part (reference_edges), counted when the entries are
 * written, never the people the change excludes (the approver and the
 * proposal's author, or the person who trashed the part), and at most
 * `NOTIFICATION_RECIPIENT_CAP` people per change, the first by subject id
 * (one `notification-fanout-truncated` log line when more were left out).
 * Each recipient then keeps at most `INBOX_RETENTION` entries, the newest.
 * No audit row and no event: an entry is a derived notice that grants
 * nothing.
 *
 * `override-source-changed` (written by `recordPartPublished` only, besides
 * that document's `part-republished` entry): for each recipient document,
 * the override rows (DG-138, revision_override_bases) of its head revision
 * and of its current publication's revision that name the part
 * (`ws/<partId>`) and recorded a source hash, at most
 * `DOCUMENT_BUDGETS.embeds` per revision. The new publication's source hash
 * of each row's directive and fragment is computed on the server from the
 * stored part revision (`overrideSourceHash` through the content engine, the
 * same engine the references read uses); nothing the client sent counts.
 * One entry per document when, for at least one row, that hash (1) is not
 * null and differs from the row's recorded source hash and (2) differs from
 * the previous current publication's hash for the same directive and
 * fragment. Without a previous publication, or when its source is
 * unreadable or yields no text, (2) holds whenever (1) does. Each part
 * revision is read once per approval. No content engine (not built, or it
 * fails to load), or a hash the engine cannot compute, writes no
 * `override-source-changed` entry for that row; the approval never fails
 * because of it.
 *
 * Reading (`createInbox`): the caller's own entries, newest first, each
 * checked again at read time. An entry is listed only while the caller may
 * read the using document as GET /api/v1/documents/{id} does (`document.read`
 * on its head and the authoring rule) and may read the part: the entry's
 * publication (`publication.read`) for `part-republished` and
 * `override-source-changed`, and for `part-withdrawn` the withdrawn probe of
 * document resolution (could the caller read that publication were the part
 * not in the trash) while the part is in the trash, `publication.read` once
 * it was restored. Any other entry is withheld: not listed, not counted, no
 * placeholder. Personal API keys never reach the inbox.
 *
 * DG-210 (schema 45) adds the collaboration events, written by
 * `createNotifier` after the comment, lock or review transaction committed
 * (see there), and read back under the rule of the thing they are about: a
 * comment event while the caller may read the thread as the comments routes
 * decide it (`commentAccess` and `threadVisible`), `lock-takeover-request`
 * while the caller may read the document as GET /api/v1/documents/{id} does,
 * a review event while the caller may read the proposal (`proposal.read`).
 *
 * DG-261 (schema 49) adds `project-stage`: a published project's stage moved
 * (project-services.mjs `setProjectStage`). The entry names the publication
 * the move created and is read back while the caller may read that
 * publication (`publication.read`), with the stage that publication holds.
 *
 * DG-262 (schema 51) adds the application events and `project-release`. An
 * application entry names its application and is read back while the caller
 * may read the project (its head as GET /api/v1/documents/{id}, else its
 * current publication), with the application's id and, for
 * `project-application`, its note, else its decision comment. A
 * `project-release` entry names the releases document and its publication
 * and is read back while the caller may read that publication and the
 * project, with the version of the first release that publication holds.
 *
 * DG-276 (schema 55) adds `owner-handover`: a shared document's owner (or a
 * manager of its folder) made the recipient its owner (folder-services
 * `setDocumentOwner`). It is read back while the caller may read the
 * document: its head's title when they may author it (as GET
 * /api/v1/documents/{id}), else its current publication's (in Public an
 * owner is often only a reader). Not switchable in Settings and not muted.
 *
 * DG-309 (schema 67) adds `feedback-fixed`: a release fixed feedback the
 * recipient sent (`recordFeedbackFixed`, written once per person and release
 * when that release first starts). It names the release, no document and no
 * actor, and is read back with the recipient's own submissions fixed in that
 * release (at most FEEDBACK_FIXED_ITEMS, their titles as they sent them);
 * with none left it is withheld. Not switchable in Settings and not muted.
 */
export const INBOX_RETENTION = 500;
export const INBOX_PAGE_CANDIDATES = 200;
/** The most listed unread entries `unread` counts. */
export const INBOX_UNREAD_WINDOW = 100;
/** DG-210: the most people one collaboration event notifies. */
export const NOTIFICATION_RECIPIENT_CAP = 200;
/** DG-210: a later event of the same kind on a thread joins the entry this long. */
export const NOTIFICATION_BURST_MINUTES = 10;
const PART_EVENTS = Object.freeze([
  "part-republished",
  "part-withdrawn",
  "override-source-changed",
]);
const COMMENT_EVENTS = Object.freeze([
  "comment-new",
  "comment-reply",
  "comment-mention",
  "comment-resolved",
  "comment-reopened",
]);
const REVIEW_EVENTS = Object.freeze(["review-requested", "review-decided"]);
/**
 * DG-261 and DG-262: the project events (RS-23 contract §5). Not switchable
 * in Settings yet (notification_settings' check lists NOTIFICATION_EVENTS
 * only); Mute on the project applies.
 */
export const PROJECT_EVENTS = Object.freeze([
  "project-stage",
  "project-application",
  "project-application-approved",
  "project-application-declined",
  "project-release",
]);
/** DG-262: the project events about one application to contribute. */
export const APPLICATION_EVENTS = Object.freeze([
  "project-application",
  "project-application-approved",
  "project-application-declined",
]);
/**
 * DG-276: a document was handed to the recipient. Always delivered: not
 * switchable in Settings (notification_settings' check lists
 * NOTIFICATION_EVENTS only) and not dropped by Mute.
 */
export const OWNERSHIP_EVENTS = Object.freeze(["owner-handover"]);
/**
 * DG-309: a release fixed the recipient's feedback. Always delivered: not
 * switchable in Settings and not muted (it is about no document).
 */
export const FEEDBACK_EVENTS = Object.freeze(["feedback-fixed"]);
/** DG-309: the most fixed items one `feedback-fixed` entry lists. */
export const FEEDBACK_FIXED_ITEMS = 30;
/**
 * DG-150: whether a person also gets email about the part changes in their
 * inbox: `off` (the default), `each` (one email per change) or `daily` (one
 * summary a day). Only `part-republished` and `part-withdrawn` changes are
 * emailed (an `override-source-changed` entry comes with a
 * `part-republished` one and is not counted twice).
 */
export const EMAIL_MODES = Object.freeze(["off", "each", "daily"]);
const EMAILED_EVENTS = Object.freeze(["part-republished", "part-withdrawn"]);
/**
 * DG-150: a daily summary waits at least this long after the last one, so a
 * job that also runs at every start sends at most about one a day.
 */
export const CHANGE_DIGEST_GAP_HOURS = 20;
/** DG-150: the most people one `change-digest` run claims per transaction. */
const DIGEST_BATCH = 100;
/** The collaboration events a person can switch off (Settings › Personal). */
export const NOTIFICATION_EVENTS = Object.freeze([
  ...COMMENT_EVENTS,
  "lock-takeover-request",
  ...REVIEW_EVENTS,
]);
/**
 * DG-228 D3 (D24): a new version of the brand template a story follows or
 * pins (`template-published`), and a major version the story followed, with
 * its recorded migration diagnostics (`template-migration`). Written by the
 * template approval (`recordTemplateEntries`); not switchable and not muted.
 */
/** DG-326: the document kinds a design's inbox entry can be about, by the design's kind. */
const FOLLOWERS_OF = Object.freeze({
  "story-template": ["story"],
  "document-design": ["doc"],
  theme: [
    "story",
    "doc",
    "diagram",
    "theme",
    "story-template",
    "document-design",
  ],
});
export const TEMPLATE_EVENTS = Object.freeze([
  "template-published",
  "template-migration",
]);
const EVENTS = Object.freeze([
  ...PART_EVENTS,
  ...NOTIFICATION_EVENTS,
  ...PROJECT_EVENTS,
  ...OWNERSHIP_EVENTS,
  ...FEEDBACK_EVENTS,
  ...TEMPLATE_EVENTS,
]);
/** The events a person's Mute on the document drops. */
const MUTED_EVENTS = Object.freeze([...COMMENT_EVENTS, ...PROJECT_EVENTS]);
/**
 * The kinds a part-changed entry names. DG-288: `story`, a story whose shared section a
 * using story shows changed; a story save pins it (source-selection.mjs `storyReferences`).
 * The entry names the source story, not the section.
 */
const PART_KINDS = Object.freeze([
  "diagram",
  "component",
  "doc",
  "image",
  "story",
]);
const BATCH = 100;
const SKIPPED = Object.freeze([
  "forbidden",
  "not-found",
  "invalid-scope",
  "dependency-denied",
  "audience-unproven",
]);
const budgetStop = (e) =>
  e?.name === "StoreError" &&
  ["read-budget-exceeded", "capacity-exceeded"].includes(e.code);
const refused = (e) =>
  e?.name === "StoreError" && ["not-found", "invalid-input"].includes(e.code);

/**
 * DG-339: one `inbox.changed` change notice per person and write
 * transaction whose inbox entries it wrote (a new entry, a burst join) or
 * marked read. It names only that person (`resourceId` is the recipient's
 * subject id) and carries a request ID generated once per transaction, so
 * it reveals no sender, document, entry or writing request; the change
 * stream delivers it to that person alone (event-services.mjs, the "self"
 * rule). It rides the transaction's one outbox statement (postgres.mjs), so
 * a transaction that already commits an event pays nothing more, and one
 * that commits none pays that statement once, however many people it names.
 */
const announcedInboxes = new WeakMap();
function inboxChanged(tx, recipients) {
  let seen = announcedInboxes.get(tx);
  for (const id of recipients) {
    if (typeof id !== "string") continue;
    if (!seen)
      announcedInboxes.set(
        tx,
        (seen = { requestId: `inbox-${randomUUID()}`, people: new Set() }),
      );
    if (seen.people.has(id)) continue;
    seen.people.add(id);
    tx.outbox.enqueue({
      type: "inbox.changed",
      resourceId: id,
      requestId: seen.requestId,
    });
  }
}

/**
 * The live `doc` and `story` documents (DG-288: a story shows shared sections and assets)
 * using `partId` (head revision or current publication), except those the `excluded` people
 * own, in owner order: `{ id, owner_id }`. DG-150: at most the first `owners` owners by id
 * plus one (so the caller sees that the cap cut someone), and of each owner at most
 * INBOX_RETENTION documents (the inbox keeps no more), lowest id first.
 */
async function usingDocuments(tx, partId, excluded, owners) {
  const skip = [...new Set(excluded.filter(Boolean).map(requireUuid))];
  const { rows } = await tx.query(
    `WITH used AS (
       SELECT d.id, d.owner_id
         FROM public.reference_edges e
         JOIN public.documents d ON d.id=e.source_document_id
        WHERE e.target_document_id=$1
          AND d.id<>$1
          AND d.deleted_at IS NULL
          AND d.kind IN ('doc','story')
          AND NOT (d.owner_id=ANY($2::uuid[]))
          AND ((e.role='head' AND e.revision_id=d.head_revision_id)
            OR (e.role='publication' AND e.publication_id=d.publication_id))
        GROUP BY d.id, d.owner_id),
     first_owners AS (
       SELECT DISTINCT owner_id FROM used ORDER BY owner_id LIMIT $3),
     ranked AS (
       SELECT u.id, u.owner_id,
              row_number() OVER (PARTITION BY u.owner_id ORDER BY u.id) AS n
         FROM used u JOIN first_owners f ON f.owner_id=u.owner_id)
     SELECT id, owner_id FROM ranked WHERE n<=$4 ORDER BY owner_id, id`,
    [partId, skip, owners + 1, INBOX_RETENTION],
  );
  return rows;
}

/** One `event` entry for `publicationId` of `partId` per using document row. */
async function insertEntries(tx, rows, { partId, publicationId, event }) {
  if (!rows.length) return;
  await tx.query(
    `INSERT INTO public.notification_entries
            (id, recipient_id, document_id, part_document_id, event, publication_id)
     SELECT r.id, r.recipient_id, r.document_id, $4::uuid, $5::text, $6::uuid
       FROM unnest($1::uuid[], $2::uuid[], $3::uuid[]) WITH ORDINALITY
            AS r(id, recipient_id, document_id, position)
      ORDER BY r.position`,
    [
      rows.map(() => randomUUID()),
      rows.map((row) => row.owner_id),
      rows.map((row) => row.id),
      partId,
      event,
      publicationId,
    ],
  );
  inboxChanged(
    tx,
    rows.map((row) => row.owner_id),
  );
}

/**
 * Only this call's recipients, in owner order; each one's entries beyond
 * the newest INBOX_RETENTION are read through the recipient index, so the
 * trim touches at most INBOX_RETENTION plus this call's entries per
 * recipient, never anyone else's.
 */
async function trim(tx, rows) {
  const recipients = [...new Set(rows.map((row) => row.owner_id))];
  if (!recipients.length) return;
  await tx.query(
    `DELETE FROM public.notification_entries n
      USING (SELECT old.id
               FROM unnest($1::uuid[]) AS r(id)
               CROSS JOIN LATERAL (
                 SELECT x.id
                   FROM public.notification_entries x
                  WHERE x.recipient_id=r.id
                  ORDER BY x.created_at DESC, x.id DESC
                 OFFSET $2) old) stale
      WHERE n.id=stale.id`,
    [recipients, INBOX_RETENTION],
  );
}

const strictUtf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
function decoded(bytes) {
  try {
    return strictUtf8.decode(bytes);
  } catch {
    return null;
  }
}

/**
 * The ids of the `documents` (using documents of `partId`) that get an
 * `override-source-changed` entry for `publicationId` (see the module
 * header). An empty set when no row qualifies or no content engine is
 * available.
 */
async function overrideSourceChanged(
  tx,
  { partId, publicationId, previousPublicationId, content, documents },
) {
  if (!documents.length) return new Set();
  const { rows } = await tx.query(
    `SELECT DISTINCT s.document_id, b.directive, b.fragment, b.source_hash
       FROM (SELECT d.id AS document_id, d.head_revision_id AS revision_id
               FROM public.documents d
              WHERE d.id=ANY($1::uuid[])
             UNION
             SELECT d.id, p.revision_id
               FROM public.documents d
               JOIN public.publications p
                 ON p.id=d.publication_id AND p.document_id=d.id
              WHERE d.id=ANY($1::uuid[])) s
      CROSS JOIN LATERAL (
        SELECT x.directive, x.fragment, x.source_hash
          FROM public.revision_override_bases x
         WHERE x.revision_id=s.revision_id
           AND x.reference=$2
           AND x.source_hash IS NOT NULL
         ORDER BY x.directive, x.fragment, x.occurrence
         LIMIT $3) b
      ORDER BY s.document_id, b.directive, b.fragment, b.source_hash`,
    [documents, `ws/${partId}`, DOCUMENT_BUDGETS.embeds],
  );
  if (!rows.length) return new Set();
  let engine = null;
  try {
    engine = await overrideEngineOf(content);
  } catch {
    engine = null;
  }
  if (!engine) return new Set();
  const { rows: sources } = await tx.query(
    `SELECT p.id, r.id AS revision_id, r.source_bytes
       FROM public.publications p
       JOIN public.revisions r
         ON r.id=p.revision_id AND r.document_id=p.revision_document_id
      WHERE p.document_id=$1 AND p.id=ANY($2::uuid[])`,
    [partId, [publicationId, previousPublicationId].filter(Boolean)],
  );
  const source = new Map(sources.map((s) => [s.id, s]));
  const hashes = overrideSourceHashes(engine),
    memo = new Map();
  // The source hash of `key` in publication `id`'s revision, or null.
  const hash = async (id, key) => {
    const s = id ? source.get(id) : undefined;
    if (!s) return null;
    const k = JSON.stringify([s.revision_id, key.directive, key.fragment]);
    if (!memo.has(k))
      memo.set(
        k,
        hashes(s.revision_id, decoded(s.source_bytes), key).catch(() => null),
      );
    return memo.get(k);
  };
  const changed = new Set();
  for (const row of rows) {
    if (changed.has(row.document_id)) continue;
    const next = await hash(publicationId, row);
    if (next === null || next === row.source_hash) continue;
    if (next === (await hash(previousPublicationId, row))) continue;
    changed.add(row.document_id);
  }
  return changed;
}

/**
 * DG-150: the entries of one part change (`notice`: `{ partId,
 * publicationId, previousPublicationId, event, excluded, parentId }`, see
 * `recordPartPublished` and `recordPartWithdrawn`), written in `tx`. At most
 * `cap` recipients, the first by subject id; the rest get no entry and
 * `notification-fanout-truncated` is logged (`logger`), once per change.
 * Resolves to the number of entries written.
 */
async function writePartChange(
  tx,
  notice,
  { content, logger, cap, written = null },
) {
  let using = (
    await usingDocuments(tx, notice.partId, notice.excluded, cap)
  ).filter((row) => row.id !== notice.parentId);
  const owners = [...new Set(using.map((row) => row.owner_id))];
  if (owners.length > cap) {
    const kept = new Set(owners.slice(0, cap));
    using = using.filter((row) => kept.has(row.owner_id));
    logSafely(logger, {
      event: "notification-fanout-truncated",
      kind: notice.event,
      cap,
    });
  }
  if (!using.length) return 0;
  // DG-150: how many documents of each recipient the change names.
  if (written)
    for (const row of using)
      written.set(row.owner_id, (written.get(row.owner_id) ?? 0) + 1);
  await insertEntries(tx, using, {
    partId: notice.partId,
    publicationId: notice.publicationId,
    event: notice.event,
  });
  let overridden = [];
  if (notice.event === "part-republished") {
    const changed = await overrideSourceChanged(tx, {
      partId: notice.partId,
      publicationId: notice.publicationId,
      previousPublicationId: notice.previousPublicationId,
      content,
      documents: using.map((row) => row.id),
    });
    overridden = using.filter((row) => changed.has(row.id));
    await insertEntries(tx, overridden, {
      partId: notice.partId,
      publicationId: notice.publicationId,
      event: "override-source-changed",
    });
  }
  await trim(tx, using);
  return using.length + overridden.length;
}

function logSafely(logger, event) {
  if (typeof logger !== "function") return;
  try {
    logger(event);
  } catch {
    // A logger failure never fails the change it reports on.
  }
}

/**
 * DG-150: queue `notice` in `tx` (one `part_change_notices` row) and drain
 * it once `tx` has committed (`drainPartNotices`, its own transaction).
 * False, and nothing written, when `tx` cannot run work after its commit (a
 * test double) or the schema has no queue (before migration 158): the
 * caller then writes the entries in `tx`, as before.
 */
async function queuePartChange(
  tx,
  notice,
  { content, logger, cap, mail, origin },
) {
  if (typeof tx.afterCommit !== "function") return false;
  if (!(await historySchema(tx)).partChangeNotices) return false;
  const id = randomUUID();
  await tx.query(
    `INSERT INTO public.part_change_notices
            (id, part_document_id, publication_id, previous_publication_id,
             event, excluded_ids, parent_document_id)
     VALUES ($1, $2, $3, $4, $5, $6::uuid[], $7)`,
    [
      id,
      notice.partId,
      notice.publicationId,
      notice.previousPublicationId,
      notice.event,
      notice.excluded,
      notice.parentId,
    ],
  );
  tx.afterCommit((store) =>
    drainPartNotices(store, {
      ids: [id],
      content,
      logger,
      cap,
      mail,
      origin,
    }),
  );
  return true;
}

/**
 * DG-150: write the entries of waiting part changes, each in a transaction
 * of its own that also deletes its queue row, so a change reaches the
 * inboxes once: a second drain of the same row finds it gone (the delete
 * waits for a drain in progress and then removes nothing) and writes
 * nothing. `ids`: only these rows (the after-commit drain of one change);
 * without them the oldest rows first, at most `limit` (the daily job
 * `part-change-drain`, which also runs at every start). A row whose drain
 * fails stays for the next run and is logged
 * (`part-change-notice-failed`, its code only); the others go on. The
 * entries of a change name the people who use the part when it is drained,
 * not when it was queued. Resolves `{ drained, entries, failed }`.
 *
 * DG-150 S2: with a `mail` port whose system sender can send and the public
 * `origin`, each recipient who chose `each` (and is not suspended and has not
 * lost eligibility) also gets one email per change, after the transaction
 * that wrote their entries committed (`sendChangeEmails`): at most once, a
 * failed send is not repeated. The sends run in the background unless
 * `waitForMail`, which adds `emailed` (sent) and `emailFailed` to the result.
 */
export async function drainPartNotices(
  store,
  {
    ids = null,
    content = null,
    logger = null,
    cap = NOTIFICATION_RECIPIENT_CAP,
    limit = 1000,
    mail = null,
    origin = null,
    waitForMail = false,
  } = {},
) {
  const result = { drained: 0, entries: 0, failed: 0 };
  const wanted = ids === null ? null : ids.map(requireUuid);
  const skipped = [];
  const sender = changeMail(mail, origin);
  const emails = [];
  for (let i = 0; wanted ? i < wanted.length : i < limit; i++) {
    let found = false,
      pending = [];
    try {
      await store.transaction(async (tx) => {
        found = false;
        const { rows } = await tx.query(
          `DELETE FROM public.part_change_notices
            WHERE id=(SELECT id FROM public.part_change_notices
                       WHERE ($1::uuid IS NULL OR id=$1)
                         AND NOT (id=ANY($2::uuid[]))
                       ORDER BY created_at, id
                       LIMIT 1)
           RETURNING id, part_document_id, publication_id,
                     previous_publication_id, event, excluded_ids,
                     parent_document_id`,
          [wanted ? wanted[i] : null, skipped],
        );
        const row = rows[0];
        if (!row) return;
        found = row.id;
        const written = sender ? new Map() : null;
        result.entries += await writePartChange(
          tx,
          {
            partId: row.part_document_id,
            publicationId: row.publication_id,
            previousPublicationId: row.previous_publication_id,
            event: row.event,
            excluded: row.excluded_ids,
            parentId: row.parent_document_id,
          },
          { content, logger, cap, written },
        );
        pending = written?.size
          ? (await eachRecipients(tx, [...written.keys()])).map((r) => ({
              objectId: r.object_id,
              event: row.event,
              documents: written.get(r.id),
            }))
          : [];
      });
    } catch (e) {
      result.failed++;
      logSafely(logger, {
        event: "part-change-notice-failed",
        code: e?.code ?? e?.name ?? "error",
      });
      // Without a row id the failure came before the claim: stop the sweep.
      if (wanted === null && typeof found !== "string") break;
      if (typeof found === "string") skipped.push(found);
      continue;
    }
    if (found) result.drained++;
    emails.push(...pending);
    if (!found && wanted === null) break;
  }
  if (emails.length) {
    const sending = sendChangeEmails(sender, origin, emails, logger, (m) =>
      partChangeEmail({ event: m.event, documents: m.documents, origin }),
    );
    if (waitForMail) {
      const sent = await sending;
      result.emailed = sent.sent;
      result.emailFailed = sent.failed;
    } else sending.catch(() => {});
  }
  return result;
}

/**
 * DG-150: the mail port when change emails can go: its system sender can
 * send (no SMTP settings, no change email) and the configured public origin
 * gives the link. Null otherwise.
 */
function changeMail(mail, origin) {
  if (mail?.capabilities?.sendAsSystem !== true) return null;
  if (typeof origin !== "string" || !origin) return null;
  return mail;
}

/**
 * DG-150: of the people `ids`, those who chose `each`, are not suspended and
 * have not lost eligibility (stored evidence, subject-eligibility.mjs):
 * `{ id, object_id }`. None before migration 159.
 */
async function eachRecipients(tx, ids) {
  if (!(await historySchema(tx)).notificationEmail) return [];
  const { rows } = await tx.query(
    `SELECT s.id, s.object_id
       FROM unnest($1::uuid[]) AS r(id)
       JOIN public.subjects s ON s.id=r.id
       JOIN public.notification_settings n ON n.subject_id=s.id
       ${LAST_CHECK}
      WHERE n.email_mode='each'
        AND s.suspended_at IS NULL AND ${NOT_INELIGIBLE}
      ORDER BY s.id`,
    [ids],
  );
  return rows;
}

/**
 * DG-150: sends `emails` (`{ objectId, ... }`, the message made by
 * `design`) one after the other from the system sender, never failing:
 * a refused or failed send is counted and dropped. Logs
 * `part-change-email` with the counts only, never an address or a name.
 */
async function sendChangeEmails(mail, origin, emails, logger, design) {
  const counts = { sent: 0, failed: 0 };
  for (const email of emails) {
    let outcome;
    try {
      outcome = await sendThroughMail(mail, {
        from: { kind: "system" },
        to: { objectId: String(email.objectId).toLowerCase() },
        message: design(email),
      });
    } catch {
      outcome = null;
    }
    if (outcome?.status === "sent") counts.sent++;
    else counts.failed++;
  }
  logSafely(logger, { event: "part-change-email", ...counts });
  return counts;
}

/**
 * DG-150: the daily job `change-digest`. Each person who chose `daily` (not
 * suspended, not ineligible) and whose last summary is at least
 * CHANGE_DIGEST_GAP_HOURS before `now` is claimed in a transaction that
 * moves `digest_through` to `now` only while it still holds the value read
 * (so two processes running the job claim a person once), at most
 * DIGEST_BATCH people per transaction, at most `limit` in all. After that
 * transaction commits, each claimed person with part change entries in the
 * window (`digest_through` before, `now`] gets one summary: how many parts
 * changed and in how many of their documents. A window whose entries the
 * inbox already trimmed counts only what is left. Without a system sender
 * or an origin, or before migration 159, nothing is claimed or sent.
 * Resolves `{ claimed, emailed, emailFailed }`.
 */
export async function sendChangeDigests(
  store,
  {
    mail = null,
    origin = null,
    logger = null,
    now = new Date(),
    limit = 10000,
  } = {},
) {
  const result = { claimed: 0, emailed: 0, emailFailed: 0 };
  const sender = changeMail(mail, origin);
  if (!sender) return result;
  const cutoff = new Date(now).toISOString();
  let after = "00000000-0000-0000-0000-000000000000";
  while (result.claimed < limit) {
    let claimed = [],
      digests = [];
    await store.transaction(async (tx) => {
      claimed = [];
      digests = [];
      if (!(await historySchema(tx)).notificationEmail) return;
      ({ rows: claimed } = await tx.query(
        `WITH due AS (
           SELECT n.subject_id, n.digest_through AS since, s.object_id
             FROM public.notification_settings n
             JOIN public.subjects s ON s.id=n.subject_id
             ${LAST_CHECK}
            WHERE n.email_mode='daily' AND n.subject_id>$2
              AND s.suspended_at IS NULL AND ${NOT_INELIGIBLE}
              AND (n.digest_through IS NULL
                   OR n.digest_through<=$1::timestamptz - make_interval(hours => $4::int))
            ORDER BY n.subject_id
            LIMIT $3)
         UPDATE public.notification_settings n
            SET digest_through=$1::timestamptz
           FROM due
          WHERE n.subject_id=due.subject_id
            AND n.email_mode='daily'
            AND n.digest_through IS NOT DISTINCT FROM due.since
         RETURNING n.subject_id AS id, due.since, due.object_id`,
        [
          cutoff,
          after,
          Math.min(DIGEST_BATCH, limit - result.claimed),
          CHANGE_DIGEST_GAP_HOURS,
        ],
      ));
      if (!claimed.length) return;
      ({ rows: digests } = await tx.query(
        `SELECT c.id, c.object_id,
                count(DISTINCT x.part_document_id)::int AS parts,
                count(DISTINCT x.document_id)::int AS documents
           FROM unnest($1::uuid[], $2::uuid[], $3::timestamptz[])
                AS c(id, object_id, since)
           JOIN public.notification_entries x
             ON x.recipient_id=c.id
            AND x.event=ANY($4::text[])
            AND x.created_at>COALESCE(c.since, $5::timestamptz - interval '1 day')
            AND x.created_at<=$5::timestamptz
          GROUP BY c.id, c.object_id
          ORDER BY c.id`,
        [
          claimed.map((r) => r.id),
          claimed.map((r) => r.object_id),
          claimed.map((r) => r.since),
          EMAILED_EVENTS,
          cutoff,
        ],
      ));
    });
    if (!claimed.length) break;
    result.claimed += claimed.length;
    after = claimed
      .map((r) => r.id)
      .sort()
      .at(-1);
    if (!digests.length) continue;
    const sent = await sendChangeEmails(
      sender,
      origin,
      digests.map((d) => ({
        objectId: d.object_id,
        parts: d.parts,
        documents: d.documents,
      })),
      logger,
      (m) =>
        partChangeDigestEmail({
          parts: m.parts,
          documents: m.documents,
          origin,
        }),
    );
    result.emailed += sent.sent;
    result.emailFailed += sent.failed;
  }
  return result;
}

/**
 * Approval hook: `publicationId` is the part's new current publication
 * (its first included), `previousPublicationId` the current publication it
 * replaced (null for the first). Excludes the approver and the proposal's
 * author. Writes a `part-republished` entry per using document, then an
 * `override-source-changed` entry for those whose overridden source text
 * changed (`content` is the content compatibility service or engine; see
 * the module header). DG-574: `parentId`, the document an owned chart is
 * published with, gets no entry: it is published in the same step.
 *
 * DG-150: the entries are written after the approval committed, from the
 * queue (`queuePartChange`); `notices` carries the `logger` and the
 * recipient `cap` of that drain. Resolves to the number of entries written
 * in `tx`: 0 once queued.
 */
export async function recordPartPublished(
  tx,
  {
    partId,
    publicationId,
    approverId,
    authorId,
    previousPublicationId = null,
    content = null,
    parentId = null,
    notices = null,
  },
) {
  requireUuid(partId);
  requireUuid(publicationId);
  if (previousPublicationId !== null) requireUuid(previousPublicationId);
  if (parentId !== null) requireUuid(parentId);
  const notice = {
    partId,
    publicationId,
    previousPublicationId,
    event: "part-republished",
    excluded: [
      ...new Set([approverId, authorId].filter(Boolean).map(requireUuid)),
    ],
    parentId,
  };
  const options = drainOptions(content, notices);
  if (await queuePartChange(tx, notice, options)) return 0;
  return writePartChange(tx, notice, options);
}

function drainOptions(content, notices) {
  return {
    content,
    logger: notices?.logger ?? null,
    cap: notices?.cap ?? NOTIFICATION_RECIPIENT_CAP,
    mail: notices?.mail ?? null,
    origin: notices?.origin ?? null,
  };
}

/**
 * Trash hook: entries name the part's current publication at the time it
 * went to the trash; a part never published gets none. Excludes the person
 * who trashed it. DG-150: written after the trash committed, as
 * `recordPartPublished`'s.
 */
export async function recordPartWithdrawn(
  tx,
  { partId, actorId, notices = null },
) {
  requireUuid(partId);
  const { rows } = await tx.query(
    "SELECT publication_id FROM public.documents WHERE id=$1",
    [partId],
  );
  const publicationId = rows[0]?.publication_id ?? null;
  if (publicationId === null) return 0;
  const notice = {
    partId,
    publicationId,
    previousPublicationId: null,
    event: "part-withdrawn",
    excluded: [...new Set([actorId].filter(Boolean).map(requireUuid))],
    parentId: null,
  };
  const options = drainOptions(null, notices);
  if (await queuePartChange(tx, notice, options)) return 0;
  return writePartChange(tx, notice, options);
}

/**
 * DG-228 D3: the template inbox entries of one template publication
 * (`templateFanOut`'s `entries`: `{ ownerId, documentId, event }`, one per
 * story), written in the template approval's own transaction. The part
 * columns name the template document and its publication; `document_id` the
 * story. A replayed fan-out adds nothing (the unique index of schema 79).
 * Each recipient then keeps at most INBOX_RETENTION entries. Resolves to the
 * number of entries written.
 */
export async function recordTemplateEntries(
  tx,
  { templateDocumentId, publicationId, entries },
) {
  requireUuid(templateDocumentId);
  requireUuid(publicationId);
  const rows = (entries ?? []).filter((entry) =>
    TEMPLATE_EVENTS.includes(entry?.event),
  );
  if (!rows.length) return 0;
  for (const row of rows) {
    requireUuid(row.ownerId);
    requireUuid(row.documentId);
  }
  const { rows: written } = await tx.query(
    `INSERT INTO public.notification_entries
            (id, recipient_id, document_id, part_document_id, event, publication_id)
     SELECT r.id, r.recipient_id, r.document_id, $4::uuid, r.event, $5::uuid
       FROM unnest($1::uuid[], $2::uuid[], $3::uuid[], $6::text[]) WITH ORDINALITY
            AS r(id, recipient_id, document_id, event, position)
      ORDER BY r.position
     ON CONFLICT (recipient_id, document_id, publication_id, event)
        WHERE event IN ('template-published','template-migration')
     DO NOTHING
     RETURNING recipient_id`,
    [
      rows.map(() => randomUUID()),
      rows.map((row) => row.ownerId),
      rows.map((row) => row.documentId),
      templateDocumentId,
      publicationId,
      rows.map((row) => row.event),
    ],
  );
  // A replayed fan-out wrote nothing and announces no one.
  inboxChanged(
    tx,
    written.map((row) => row.recipient_id),
  );
  await trim(
    tx,
    rows.map((row) => ({ owner_id: row.ownerId })),
  );
  return written.length;
}

/**
 * DG-309: one `feedback-fixed` entry for release `version` per person in
 * `recipients` (subject ids), called inside the transaction that marked
 * their feedback fixed. A person who already has the entry for that release
 * gets no second one. Each recipient then keeps at most INBOX_RETENTION
 * entries. Resolves to the number of entries written.
 */
export async function recordFeedbackFixed(tx, { recipients, version }) {
  if (typeof version !== "string" || !/^[a-zA-Z0-9._+-]{1,128}$/.test(version))
    throw new StoreError("invalid-input");
  const people = [...new Set(recipients.map(requireUuid))].sort();
  if (!people.length) return 0;
  const { rows: written } = await tx.query(
    `INSERT INTO public.notification_entries
            (id, recipient_id, event, release_version)
     SELECT r.id, r.recipient_id, 'feedback-fixed', $3::text
       FROM unnest($1::uuid[], $2::uuid[]) WITH ORDINALITY
            AS r(id, recipient_id, position)
      ORDER BY r.position
     ON CONFLICT (recipient_id, release_version) WHERE event='feedback-fixed'
     DO NOTHING
     RETURNING recipient_id`,
    [people.map(() => randomUUID()), people, version],
  );
  // A person who already had the entry is not announced again.
  inboxChanged(
    tx,
    written.map((row) => row.recipient_id),
  );
  await trim(
    tx,
    people.map((id) => ({ owner_id: id })),
  );
  return written.length;
}

/**
 * DG-210 delivery: `deliver(note)` runs once, after the transaction that
 * caused the event committed, in a transaction of its own, so a failed
 * delivery never fails or undoes the request; it is logged
 * (`notification-delivery-failed`) and resolves to 0. Notes:
 *
 * - a comment event `{ event, actorId, documentId, threadId, commentId,
 *   mentions?, mentionGroups? }`, `event` one of `comment-new`,
 *   `comment-reply`, `comment-resolved` and `comment-reopened`;
 * - `{ event: "lock-takeover-request", actorId, documentId, recipientIds }`
 *   (the lock's holder);
 * - `{ event: "review-requested", actorId, documentId, proposalId,
 *   folderId }` (the target folder's owners);
 * - `{ event: "review-decided", actorId, documentId, proposalId,
 *   recipientIds }` (the proposal's author);
 * - `{ event: "project-stage", actorId, documentId, publicationId,
 *   recipientIds }` (DG-261: the project's members and, since DG-262, its
 *   followers);
 * - `{ event: "project-application", actorId, documentId, applicationId,
 *   folderId, recipientIds }` (DG-262: the project's owner and the owners
 *   and co-owners of its folder `folderId`);
 * - `{ event: "project-application-approved" | "project-application-declined",
 *   actorId, documentId, applicationId, recipientIds }` (the applicant);
 * - `{ event: "project-release", actorId, documentId, partDocumentId,
 *   publicationId, recipientIds }` (DG-262: a publication `publicationId`
 *   of the project's releases document `partDocumentId`, to its followers
 *   and members);
 * - `{ event: "owner-handover", actorId, documentId, recipientIds }`
 *   (DG-276: the document's new owner).
 *
 * Recipients of a comment event, the first reason winning: the people the
 * entry mentions and the members of a mentioned group (Administrators: the
 * current administrators; Owners: the document's owners), as
 * `comment-mention`; then the document's owners, the people watching the
 * document and, for a reply, resolve or reopen, the thread's participants.
 * The document's owners are its owner and the owners and co-owners of its
 * folder (`folder_owners` and user grants of role `folder-owner`). Current
 * administrators hold the stored administrator role or, while an
 * administrator group is configured, were in it at their last checked
 * sign-in. Dropped: the actor; anyone suspended, ineligible or of another
 * tenant; anyone who switched that event kind off; for a comment event
 * anyone who muted the document or the thread; for a project event anyone
 * who muted the project. At most `recipientCap`
 * people; the rest are cut and logged (`notification-fanout-truncated`).
 * Access is not checked here: the inbox checks it when the person reads.
 *
 * Burst: a person's comment entry of the same kind on the same thread made
 * in the last NOTIFICATION_BURST_MINUTES absorbs a later event (its count
 * grows by one, it names the newest actor and comment, and it is unread
 * again) instead of a new entry.
 */
export function createNotifier({
  store,
  tenantId,
  administratorEvidence = null,
  logger = () => {},
  recipientCap = NOTIFICATION_RECIPIENT_CAP,
}) {
  if (!Number.isSafeInteger(recipientCap) || recipientCap < 1)
    throw new Error("Invalid notification recipient cap.");
  const adminGroup = administratorEvidence?.groupObjectId ?? null,
    limit = recipientCap + 1;
  const log = (entry) => {
    try {
      logger(entry);
    } catch {
      /* Telemetry cannot change request outcomes. */
    }
  };

  async function ids(tx, sql, values) {
    const { rows } = await tx.query(sql, values);
    return rows.map((row) => row.id);
  }
  const owners = (tx, documentId) =>
    ids(
      tx,
      `SELECT x.id FROM (
         SELECT d.owner_id AS id, 0 AS reason FROM public.documents d WHERE d.id=$1
         UNION ALL
         SELECT o.subject_id, 1 FROM public.documents d
           JOIN public.folder_owners o ON o.folder_id=d.folder_id WHERE d.id=$1
         UNION ALL
         SELECT s.id, 1 FROM public.documents d
           JOIN public.folder_grants g ON g.folder_id=d.folder_id
            AND g.principal_type='user' AND g.role='folder-owner' AND g.tenant_id=$3
           JOIN public.subjects s ON s.object_id=g.object_id AND s.tenant_id=$3
          WHERE d.id=$1) x
        GROUP BY x.id ORDER BY min(x.reason), x.id LIMIT $2`,
      [documentId, limit, tenantId],
    );
  const folderOwners = (tx, folderId) =>
    ids(
      tx,
      `SELECT x.id FROM (
         SELECT o.subject_id AS id FROM public.folder_owners o WHERE o.folder_id=$1
         UNION
         SELECT s.id FROM public.folder_grants g
           JOIN public.subjects s ON s.object_id=g.object_id AND s.tenant_id=$3
          WHERE g.folder_id=$1 AND g.principal_type='user'
            AND g.role='folder-owner' AND g.tenant_id=$3) x
        ORDER BY x.id LIMIT $2`,
      [folderId, limit, tenantId],
    );
  const administrators = (tx) =>
    ids(
      tx,
      `SELECT s.id FROM public.subjects s
        WHERE s.tenant_id=$1 AND s.suspended_at IS NULL
          AND (s.atlas_administrator
            OR ($3::text IS NOT NULL AND COALESCE((
                 SELECT x.eligibility_group_ids FROM public.sessions x
                  WHERE x.subject_id=s.id AND x.eligibility_checked_at IS NOT NULL
                  ORDER BY x.eligibility_checked_at DESC LIMIT 1)
                 @> jsonb_build_array($3::text), false)))
        ORDER BY s.id LIMIT $2`,
      [tenantId, limit, adminGroup],
    );
  const watchers = (tx, documentId) =>
    ids(
      tx,
      `SELECT subject_id AS id FROM public.asset_watches
        WHERE document_id=$1 AND state='watch' ORDER BY subject_id LIMIT $2`,
      [documentId, limit],
    );
  const participants = (tx, threadId) =>
    ids(
      tx,
      `SELECT subject_id AS id FROM public.comment_participants
        WHERE thread_id=$1 ORDER BY subject_id LIMIT $2`,
      [threadId, limit],
    );

  /** `[{ id, event }]` in reason order, each person once. */
  async function candidates(tx, note) {
    const out = new Map();
    const add = (list, event) => {
      for (const id of list) if (!out.has(id)) out.set(id, event);
    };
    if (note.event === "review-requested")
      add(await folderOwners(tx, note.folderId), note.event);
    else if (note.event === "project-application") {
      add(note.recipientIds ?? [], note.event);
      add(await folderOwners(tx, note.folderId), note.event);
    } else if (!COMMENT_EVENTS.includes(note.event))
      add(note.recipientIds ?? [], note.event);
    else {
      const groups = note.mentionGroups ?? [];
      add(note.mentions ?? [], "comment-mention");
      if (groups.includes("administrators"))
        add(await administrators(tx), "comment-mention");
      const documentOwners = await owners(tx, note.documentId);
      if (groups.includes("owners")) add(documentOwners, "comment-mention");
      add(documentOwners, note.event);
      add(await watchers(tx, note.documentId), note.event);
      if (note.event !== "comment-new")
        add(await participants(tx, note.threadId), note.event);
    }
    return [...out].map(([id, event]) => ({ id, event }));
  }

  /** The candidates who stay, in order (see the header). */
  async function kept(tx, note, list) {
    if (!list.length) return [];
    const { rows } = await tx.query(
      `SELECT c.id, c.event
         FROM unnest($1::uuid[], $2::text[]) WITH ORDINALITY AS c(id, event, position)
         JOIN public.subjects s ON s.id=c.id
         ${LAST_CHECK}
        WHERE s.tenant_id=$3 AND s.suspended_at IS NULL AND ${NOT_INELIGIBLE}
          AND c.id<>$4
          AND NOT EXISTS (SELECT 1 FROM public.notification_settings n
                           WHERE n.subject_id=c.id AND c.event=ANY(n.off_events))
          AND ($5::uuid IS NULL OR NOT EXISTS (
                SELECT 1 FROM public.asset_watches w
                 WHERE w.document_id=$5 AND w.subject_id=c.id AND w.state='mute'))
          AND ($6::uuid IS NULL OR NOT EXISTS (
                SELECT 1 FROM public.comment_participants p
                 WHERE p.thread_id=$6 AND p.subject_id=c.id AND p.muted))
        ORDER BY c.position`,
      [
        list.map((c) => c.id),
        list.map((c) => c.event),
        tenantId,
        note.actorId,
        MUTED_EVENTS.includes(note.event) ? note.documentId : null,
        COMMENT_EVENTS.includes(note.event) ? note.threadId : null,
      ],
    );
    return rows;
  }

  /** Burst joins first, then one new entry per remaining person and kind. */
  async function write(tx, note, recipients) {
    let joined = new Set();
    if (note.threadId)
      for (const event of new Set(recipients.map((r) => r.event))) {
        const people = recipients.filter((r) => r.event === event);
        const { rows } = await tx.query(
          `UPDATE public.notification_entries n
              SET burst_count=n.burst_count+1, updated_at=clock_timestamp(),
                  read_at=NULL, comment_id=$4, actor_id=$5
             FROM (SELECT DISTINCT ON (x.recipient_id) x.id
                     FROM public.notification_entries x
                    WHERE x.recipient_id=ANY($1::uuid[]) AND x.thread_id=$2
                      AND x.event=$3
                      AND x.created_at > clock_timestamp() - make_interval(mins => $6)
                    ORDER BY x.recipient_id, x.created_at DESC, x.id DESC) last
            WHERE n.id=last.id AND n.burst_count < 1000000
           RETURNING n.recipient_id`,
          [
            people.map((r) => r.id),
            note.threadId,
            event,
            note.commentId ?? null,
            note.actorId,
            NOTIFICATION_BURST_MINUTES,
          ],
        );
        joined = new Set([...joined, ...rows.map((row) => row.recipient_id)]);
      }
    const fresh = recipients.filter((r) => !joined.has(r.id));
    if (fresh.length)
      await tx.query(
        `INSERT INTO public.notification_entries
                (id, recipient_id, document_id, event, thread_id, comment_id,
                 proposal_id, actor_id, publication_id, part_document_id,
                 application_id)
         SELECT r.id, r.recipient_id, $3::uuid, r.event, $4::uuid, $5::uuid,
                $6::uuid, $7::uuid, $9::uuid, $10::uuid, $11::uuid
           FROM unnest($1::uuid[], $2::uuid[], $8::text[]) WITH ORDINALITY
                AS r(id, recipient_id, event, position)
          ORDER BY r.position`,
        [
          fresh.map(() => randomUUID()),
          fresh.map((r) => r.id),
          note.documentId,
          note.threadId ?? null,
          note.commentId ?? null,
          note.proposalId ?? null,
          note.actorId,
          fresh.map((r) => r.event),
          note.publicationId ?? null,
          note.partDocumentId ?? null,
          note.applicationId ?? null,
        ],
      );
    // Joined entries are unread again; fresh ones are new: both announced.
    inboxChanged(
      tx,
      recipients.map((r) => r.id),
    );
    await trim(
      tx,
      fresh.map((r) => ({ owner_id: r.id })),
    );
    return recipients.length;
  }

  return Object.freeze({
    /** Resolves to the number of people notified; never rejects. */
    async deliver(note) {
      try {
        if (
          !NOTIFICATION_EVENTS.includes(note?.event) &&
          !PROJECT_EVENTS.includes(note?.event) &&
          !OWNERSHIP_EVENTS.includes(note?.event)
        )
          throw new StoreError("invalid-input");
        requireUuid(note.actorId);
        requireUuid(note.documentId);
        // DG-261: a stage or release event names the publication it is
        // about, a release also the releases document; DG-262: an
        // application event names its application.
        if (["project-stage", "project-release"].includes(note.event))
          requireUuid(note.publicationId);
        if (note.event === "project-release") requireUuid(note.partDocumentId);
        if (APPLICATION_EVENTS.includes(note.event))
          requireUuid(note.applicationId);
        if (note.event === "project-application") requireUuid(note.folderId);
        return await store.transaction(async (tx) => {
          const list = await kept(tx, note, await candidates(tx, note));
          if (list.length > recipientCap)
            log({
              event: "notification-fanout-truncated",
              kind: note.event,
              cap: recipientCap,
            });
          return write(tx, note, list.slice(0, recipientCap));
        });
      } catch (e) {
        log({
          event: "notification-delivery-failed",
          kind: typeof note?.event === "string" ? note.event : null,
          code: e?.code ?? e?.name ?? "error",
        });
        return 0;
      }
    },
  });
}

/** The internal position: the last entry's created_at (UTC, microseconds) and id. */
const POSITION_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}$/;
function encodePosition(row) {
  return { i: row.id, t: row.position_time };
}
function decodePosition(position) {
  if (position === null || position === undefined) return null;
  if (
    !position ||
    typeof position !== "object" ||
    Array.isArray(position) ||
    Object.keys(position).sort().join() !== "i,t" ||
    typeof position.t !== "string" ||
    !POSITION_TIME.test(position.t) ||
    !Number.isFinite(Date.parse(`${position.t.slice(0, 23)}Z`))
  )
    throw new StoreError("invalid-input");
  return { id: requireUuid(position.i), time: position.t };
}
function displayTitle(p) {
  const metadata = p.displayMetadata;
  return metadata?.status === "recorded" && typeof metadata.title === "string"
    ? metadata.title
    : "Published document";
}
/** Personal API keys never reach the inbox; a browser session only. */
function requireSessionActor(actor) {
  if (actor?.credential !== undefined) throw new StoreError("not-found");
}
/**
 * The inbox itself (list, unread, markRead, markAllRead) and the DG-210
 * notification choices (watch, setWatch, settings, setSettings): a browser session,
 * or (DG-335) with `apiKey: true` a personal API key acting as its own
 * person. Only the hosted MCP inbox adapter (routes/inbox.mjs
 * mcpInboxAdapter) passes `apiKey`; the HTTP adapter never forwards it, so the
 * /api/v1/me/inbox routes stay browser-session only. Anything else is the
 * same `not-found` as before.
 */
function requireInboxActor(actor, apiKey) {
  if (apiKey !== false && apiKey !== true)
    throw new StoreError("invalid-input");
  if (apiKey && actor?.credential === API_KEY_CREDENTIAL) return;
  requireSessionActor(actor);
}

export function createInbox(config) {
  // DG-150: whether change email can go (a system sender and the public
  // origin); the settings report it so the choice can say why it is off.
  const emailAvailable =
    changeMail(config.mail, config.changeEmailOrigin) !== null;
  const c = config.context ?? createServiceContext(config),
    sources =
      config.sources ?? createSourceSelection({ ...config, context: c });
  // Tests may lower the bound to reach a continuation with few entries.
  const bound = config.pageCandidates ?? INBOX_PAGE_CANDIDATES;
  if (!Number.isSafeInteger(bound) || bound < 1)
    throw new Error("Invalid inbox page bound.");

  function allows(decision) {
    if (decision.allowed) return true;
    if (SKIPPED.includes(decision.code)) return false;
    requireDecision(decision);
    return false;
  }
  async function factsOrNull(tx, actor, state, action, resource, operation) {
    try {
      return await c.load(tx, actor, state, action, resource, operation);
    } catch (e) {
      if (refused(e)) return null;
      throw e;
    }
  }
  const decide = (facts, actor, state, action, resource, operation = {}) =>
    allows(
      evaluatePolicy({
        facts,
        actor,
        now: state.now,
        action,
        resource,
        operation,
      }),
    );

  /** The authoring rule of GET /documents/{id}. */
  function authors(facts, actor, state, d) {
    const access = effectiveDocumentAccess({
      facts,
      actor,
      now: state.now,
      documentId: d.id,
    });
    return allows(access) && draftAccess(access, d, actor.id) !== null;
  }

  /**
   * DG-590: an entry names a document's title and never its text, so a form's
   * reader, who may not read its text (policy.mjs `formText`), still gets it.
   * `usingDocument` and `publication` answer a record for its title alone.
   */
  const IDENTITY_ONLY = Object.freeze({ identityOnly: true });
  /** The using document, readable as GET /documents/{id}; null otherwise. */
  async function usingDocument(tx, actor, state, id) {
    const facts = await factsOrNull(tx, actor, state, "document.read", {
        kind: "document",
        id,
      }),
      d = facts?.documents?.[id];
    if (!d || d.deletedAt != null) return null;
    return decide(
      facts,
      actor,
      state,
      "document.read",
      { kind: "document", id, revisionId: d.headRevisionId },
      IDENTITY_ONLY,
    ) && authors(facts, actor, state, d)
      ? d
      : null;
  }
  /** The publication of a live part, readable as `publication.read`. */
  async function publication(tx, actor, state, partId, id) {
    const resource = { kind: "publication", id },
      facts = await factsOrNull(tx, actor, state, "publication.read", resource);
    if (
      !facts ||
      !decide(facts, actor, state, "publication.read", resource, IDENTITY_ONLY)
    )
      return null;
    const p = facts.publications[id];
    return p?.documentId === partId ? p : null;
  }
  /**
   * The withdrawn probe (document resolution): the part's tombstone and the
   * publication, then `publication.read` on prospective facts in which the
   * part is not in the trash. Needs no right to the trash.
   */
  async function withdrawn(tx, actor, state, partId, id) {
    const facts = await factsOrNull(
      tx,
      actor,
      state,
      "document.deleted.read",
      { kind: "document", id: partId },
      { view: "publication", publicationId: id },
    );
    const tombstone = facts?.documents?.[partId],
      p = facts?.publications?.[id];
    if (!tombstone || tombstone.deletedAt == null || p?.documentId !== partId)
      return null;
    const decision = evaluatePolicy({
      facts: {
        ...facts,
        documents: outOfTrash(facts.documents, partId),
      },
      actor,
      now: state.now,
      action: "publication.read",
      resource: { kind: "publication", id },
      operation: {},
    });
    if (decision.allowed) return p;
    if (["policy-unavailable", "capacity-exceeded"].includes(decision.code))
      throw new StoreError("unavailable");
    return null;
  }

  /** DG-210: the thread's document title as the caller may see it, or null. */
  async function commentTitle(tx, actor, state, row) {
    let a;
    try {
      a = await commentAccess(sources, tx, actor, state, row.document_id);
    } catch (e) {
      if (refused(e) || e?.code === "forbidden") return null;
      throw e;
    }
    const t = await tx.comments.thread(row.thread_id);
    if (!t || t.documentId !== row.document_id || !threadVisible(a, t))
      return null;
    if (a.draft) return a.document.title;
    const p = a.facts.publications?.[a.publication.id];
    return p ? displayTitle(p) : null;
  }
  /** DG-210: the proposal's submitted title, if the caller may read it. */
  async function reviewTitle(tx, actor, state, row) {
    const resource = { kind: "proposal", id: row.proposal_id },
      facts = await factsOrNull(tx, actor, state, "proposal.read", resource);
    if (!facts || !decide(facts, actor, state, "proposal.read", resource))
      return null;
    const m = facts.proposals?.[row.proposal_id]?.displayMetadata;
    return m?.status === "recorded" && typeof m.title === "string"
      ? m.title
      : "Review submission";
  }
  /**
   * DG-261: a project event's publication, if the caller may read it, with
   * the stage its revision holds: `{ title, stage }`, or null.
   */
  async function projectPublication(tx, actor, state, row) {
    if (!row.publication_id) return null;
    const resource = { kind: "publication", id: row.publication_id },
      facts = await factsOrNull(tx, actor, state, "publication.read", resource);
    if (!facts || !decide(facts, actor, state, "publication.read", resource))
      return null;
    const p = facts.publications[row.publication_id];
    if (p?.documentId !== row.document_id) return null;
    const text = facts.revisions?.[p.revisionId]?.yaml;
    const stage =
      typeof text === "string"
        ? inspectProfileDescriptor("project", text).profile?.stage
        : undefined;
    return typeof stage === "string" ? { title: displayTitle(p), stage } : null;
  }
  /**
   * DG-276: a shared document's title as the caller may see it (its head's
   * when they may author it, else its current publication's), or null.
   */
  async function documentTitle(tx, actor, state, documentId) {
    const d = await usingDocument(tx, actor, state, documentId);
    if (d) return d.title;
    const { rows: found } = await tx.query(
      "SELECT publication_id FROM public.documents WHERE id=$1 AND visibility='shared' AND deleted_at IS NULL",
      [documentId],
    );
    const id = found[0]?.publication_id;
    if (!id) return null;
    const p = await publication(tx, actor, state, documentId, id);
    return p ? displayTitle(p) : null;
  }
  /**
   * DG-262: the project's title as the caller may see it (its head's when
   * they may author it, else its current publication's), or null.
   */
  async function projectTitle(tx, actor, state, documentId) {
    const d = await usingDocument(tx, actor, state, documentId);
    if (d) return d.kind === "project" ? d.title : null;
    const { rows: found } = await tx.query(
      "SELECT publication_id FROM public.documents WHERE id=$1 AND kind='project' AND deleted_at IS NULL",
      [documentId],
    );
    const id = found[0]?.publication_id;
    if (!id) return null;
    const p = await publication(tx, actor, state, documentId, id);
    return p ? displayTitle(p) : null;
  }
  /**
   * DG-262: a release entry's newest release (`{ version, date }`, each null
   * when the publication has no release heading), or null
   * when the caller may not read the releases document's publication.
   */
  async function releasePublication(tx, actor, state, row) {
    const resource = { kind: "publication", id: row.publication_id },
      facts = await factsOrNull(tx, actor, state, "publication.read", resource);
    if (!facts || !decide(facts, actor, state, "publication.read", resource))
      return null;
    const p = facts.publications[row.publication_id];
    if (p?.documentId !== row.part_document_id) return null;
    const first = firstRelease(facts.revisions?.[p.revisionId]?.yaml ?? null);
    return { version: first?.version ?? null, date: first?.date ?? null };
  }
  /** DG-261 and DG-262: a project entry, or undefined when it is withheld. */
  async function projectEntry(tx, actor, state, row) {
    const base = (title) => ({
      id: row.id,
      event: row.event,
      createdAt: new Date(row.created_at).toISOString(),
      updatedAt: new Date(row.updated_at).toISOString(),
      read: row.read_at !== null,
      document: { documentId: row.document_id, title },
      actor: { id: row.actor_id, displayName: row.actor_name },
      count: Number(row.burst_count),
    });
    if (APPLICATION_EVENTS.includes(row.event)) {
      if (!row.application_id) return undefined;
      const a = await tx.projects.application(row.application_id);
      if (!a || a.projectDocumentId !== row.document_id) return undefined;
      const title = await projectTitle(tx, actor, state, row.document_id);
      if (title === null) return undefined;
      return {
        ...base(title),
        applicationId: a.id,
        ...(row.event === "project-application"
          ? { note: a.note }
          : { comment: a.comment }),
      };
    }
    if (row.event === "project-release") {
      const title = await projectTitle(tx, actor, state, row.document_id);
      if (title === null) return undefined;
      const release = await releasePublication(tx, actor, state, row);
      if (release === null) return undefined;
      return { ...base(title), version: release.version };
    }
    const shown = await projectPublication(tx, actor, state, row);
    if (shown === null) return undefined;
    return { ...base(shown.title), stage: shown.stage };
  }
  /** DG-210: a collaboration entry, or undefined when it is withheld. */
  async function collaborationEntry(tx, actor, state, row) {
    const title = COMMENT_EVENTS.includes(row.event)
      ? await commentTitle(tx, actor, state, row)
      : REVIEW_EVENTS.includes(row.event)
        ? await reviewTitle(tx, actor, state, row)
        : OWNERSHIP_EVENTS.includes(row.event)
          ? await documentTitle(tx, actor, state, row.document_id)
          : ((await usingDocument(tx, actor, state, row.document_id))?.title ??
            null);
    if (title === null) return undefined;
    return {
      id: row.id,
      event: row.event,
      createdAt: new Date(row.created_at).toISOString(),
      updatedAt: new Date(row.updated_at).toISOString(),
      read: row.read_at !== null,
      document: { documentId: row.document_id, title },
      actor: { id: row.actor_id, displayName: row.actor_name },
      count: Number(row.burst_count),
      ...(row.thread_id ? { threadId: row.thread_id } : {}),
      ...(row.proposal_id ? { proposalId: row.proposal_id } : {}),
    };
  }

  /**
   * DG-309: the release and the caller's own submissions it fixed, or
   * undefined when none is left to list.
   */
  async function feedbackEntry(tx, actor, row) {
    if (typeof row.release_version !== "string") return undefined;
    const items = await tx.feedback.fixedFor({
      tenantId: c.settings.tenantId,
      submitterId: actor.id,
      version: row.release_version,
      limit: FEEDBACK_FIXED_ITEMS,
    });
    if (!items.length) return undefined;
    return {
      id: row.id,
      event: row.event,
      createdAt: new Date(row.created_at).toISOString(),
      read: row.read_at !== null,
      release: { version: row.release_version },
      items,
    };
  }

  /** The listed entry for one row, or undefined when it is withheld. */
  async function entry(tx, actor, state, row) {
    if (!EVENTS.includes(row.event)) return undefined;
    if (FEEDBACK_EVENTS.includes(row.event))
      return checked(await feedbackEntry(tx, actor, row));
    if (PROJECT_EVENTS.includes(row.event))
      return checked(await projectEntry(tx, actor, state, row));
    if (TEMPLATE_EVENTS.includes(row.event))
      return checked(await templateEntry(tx, actor, state, row));
    if (!PART_EVENTS.includes(row.event))
      return checked(await collaborationEntry(tx, actor, state, row));
    if (!PART_KINDS.includes(row.part_kind)) return undefined;
    const d = await usingDocument(tx, actor, state, row.document_id);
    if (!d) return undefined;
    const p =
      row.event === "part-withdrawn" && row.part_deleted
        ? await withdrawn(
            tx,
            actor,
            state,
            row.part_document_id,
            row.publication_id,
          )
        : await publication(
            tx,
            actor,
            state,
            row.part_document_id,
            row.publication_id,
          );
    if (!p) return undefined;
    const value = {
      id: row.id,
      event: row.event,
      createdAt: new Date(row.created_at).toISOString(),
      read: row.read_at !== null,
      document: { documentId: row.document_id, title: d.title },
      part: {
        documentId: row.part_document_id,
        kind: row.part_kind,
        title: displayTitle(p),
        publicationId: row.publication_id,
        publicationNumber: Number(row.publication_number),
      },
    };
    return checked(value);
  }
  /**
   * DG-228 D3: a template entry (`TemplateInboxEntry`), or undefined when it
   * is withheld: the story must be readable as GET /documents/{id} and the
   * template publication as `publication.read`, both checked at every read;
   * a `template-migration` entry also needs its recorded diagnostics row.
   * `step` compares the publication with the template document's previous
   * one.
   */
  async function templateEntry(tx, actor, state, row) {
    if (!DESIGN_RECORD_KINDS.includes(row.part_kind) || row.part_deleted)
      return undefined;
    const d = await usingDocument(tx, actor, state, row.document_id);
    if (!d) return undefined;
    // A story design's followers are stories; a document design's are documents; a theme's are
    // whatever resolves one.
    if (!FOLLOWERS_OF[row.part_kind].includes(d.kind)) return undefined;
    const p = await publication(
      tx,
      actor,
      state,
      row.part_document_id,
      row.publication_id,
    );
    if (!p) return undefined;
    const number = Number(row.publication_number);
    const previous = await tx.presentationTemplates.previousPublication(
      row.part_document_id,
      number,
    );
    if (!previous) return undefined;
    const identityOf = async (revisionId) => {
      if (row.part_kind === "story-template") return templateOf(tx, revisionId);
      const stored = await tx.presentationTemplates.revisionText(revisionId);
      return designIdentity(row.part_kind, stored?.text);
    };
    const [next, before] = await Promise.all([
      identityOf(p.revisionId),
      identityOf(previous.revisionId),
    ]);
    const step =
      next && before && next.name === before.name
        ? versionStep(before.version, next.version)
        : null;
    if (!step) return undefined;
    const value = {
      id: row.id,
      event: row.event,
      createdAt: new Date(row.created_at).toISOString(),
      read: row.read_at !== null,
      document: { documentId: row.document_id, title: d.title },
      template: {
        kind: row.part_kind,
        documentId: row.part_document_id,
        title: displayTitle(p),
        name: next.name,
        version: next.version,
        step,
        publicationId: row.publication_id,
        publicationNumber: number,
      },
    };
    if (row.event === "template-migration") {
      const [migration] = await tx.presentationTemplates.migrations({
        documentId: row.document_id,
        publicationId: row.publication_id,
      });
      if (!migration) return undefined;
      value.migration = {
        valid: migration.valid,
        diagnosticTotal: migration.diagnosticTotal,
        // Only a story has slides; a design's problems belong to the whole document.
        slides:
          row.part_kind === "story-template"
            ? regroup(migration.diagnostics).length
            : 0,
        // A design's major says what it did to this follower; a story design's line names problems.
        ...(migration.outcome ? { outcome: migration.outcome } : {}),
      };
    }
    return value;
  }
  // A title outside the contract (a long legacy title) is withheld, never
  // truncated or replaced.
  function checked(value) {
    if (value === undefined) return undefined;
    try {
      validateManagedModel("InboxEntry", value);
    } catch (e) {
      if (e instanceof ProjectionValidationError) return undefined;
      throw e;
    }
    return value;
  }

  /** Up to `limit` (+1) of the caller's entries after `after`, newest first. */
  async function rows(tx, actor, { after = null, limit, unreadOnly = false }) {
    const { rows: found } = await tx.query(
      `SELECT n.id, n.event, n.document_id, n.part_document_id,
              n.publication_id, n.created_at, n.read_at,
              n.thread_id, n.proposal_id, n.actor_id, n.burst_count,
              n.application_id, n.release_version,
              n.updated_at, a.display_name AS actor_name,
              to_char(n.created_at AT TIME ZONE 'UTC',
                      'YYYY-MM-DD"T"HH24:MI:SS.US') AS position_time,
              p.number AS publication_number,
              pd.kind AS part_kind,
              pd.deleted_at IS NOT NULL AS part_deleted
         FROM public.notification_entries n
         LEFT JOIN public.publications p
           ON p.id=n.publication_id AND p.document_id=n.part_document_id
         LEFT JOIN public.documents pd ON pd.id=n.part_document_id
         LEFT JOIN public.subjects a ON a.id=n.actor_id
        WHERE n.recipient_id=$1
          AND (n.part_document_id IS NULL OR p.id IS NOT NULL)
          AND ($2::boolean IS FALSE OR n.read_at IS NULL)
          AND ($3::text IS NULL
               OR (n.created_at, n.id) < (($3::timestamp) AT TIME ZONE 'UTC', $4::uuid))
        ORDER BY n.created_at DESC, n.id DESC
        LIMIT $5`,
      [actor.id, unreadOnly, after?.time ?? null, after?.id ?? null, limit],
    );
    return found;
  }

  const capacity = (e) => {
    if (e?.code === "read-budget-exceeded")
      throw new StoreError("capacity-exceeded");
    throw e;
  };

  return Object.freeze({
    /**
     * GET /api/v1/me/inbox: one internal page
     * `{items, nextPosition, exhausted, policyVersion}`.
     */
    list({ actor, position = null, limit = 50, apiKey = false }) {
      requireInboxActor(actor, apiKey);
      if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100)
        throw new StoreError("invalid-input");
      const start = decodePosition(position);
      return c.store
        .read(async (tx) => {
          const state = await c.authenticate(tx, actor);
          const items = [];
          let after = start,
            examined = 0,
            lastReturned = null,
            outcome = null;
          scanning: while (outcome === null) {
            if (examined >= bound) {
              outcome = "budget";
              break;
            }
            const size = Math.min(BATCH, bound - examined),
              batch = await rows(tx, actor, { after, limit: size + 1 }),
              page = batch.slice(0, size);
            for (const row of page) {
              let item;
              try {
                item = await entry(tx, actor, state, row);
              } catch (e) {
                if (examined > 0 && budgetStop(e)) {
                  outcome = "budget";
                  break scanning;
                }
                throw e;
              }
              examined++;
              after = { id: row.id, time: row.position_time };
              if (item === undefined) continue;
              if (items.length === limit) {
                outcome = "more";
                break scanning;
              }
              items.push(item);
              lastReturned = encodePosition(row);
            }
            if (batch.length <= size && outcome === null) outcome = "exhausted";
          }
          const policyVersion = String(tx.policyEpoch);
          validateManagedModel("InboxPage", { items, nextCursor: null });
          if (outcome === "exhausted")
            return {
              items,
              nextPosition: null,
              exhausted: true,
              policyVersion,
            };
          const next =
            outcome === "more"
              ? lastReturned
              : after && { i: after.id, t: after.time };
          if (next === null) throw new StoreError("capacity-exceeded");
          return {
            items,
            nextPosition: next,
            exhausted: false,
            policyVersion,
          };
        })
        .catch(capacity);
    },

    /**
     * GET /api/v1/me/inbox/unread: how many of the caller's unread entries
     * would be listed, at most INBOX_UNREAD_WINDOW. Unread entries are
     * examined newest first, in batches, at most the page bound of them, as
     * the list does; a withheld entry is neither counted nor reflected in
     * `more`. `more` is true only when a listed unread entry beyond the
     * window exists, or the bound or the read budget stopped the scan before
     * the last unread entry.
     */
    unread({ actor, apiKey = false }) {
      requireInboxActor(actor, apiKey);
      return c.store
        .read(async (tx) => {
          const state = await c.authenticate(tx, actor);
          let unread = 0,
            examined = 0,
            after = null,
            more = null;
          scanning: while (more === null) {
            if (examined >= bound) {
              more = true;
              break;
            }
            const size = Math.min(BATCH, bound - examined),
              batch = await rows(tx, actor, {
                after,
                limit: size + 1,
                unreadOnly: true,
              });
            for (const row of batch.slice(0, size)) {
              let item;
              try {
                item = await entry(tx, actor, state, row);
              } catch (e) {
                // The read budget ran out: the count so far, flagged as more.
                if (examined > 0 && budgetStop(e)) {
                  more = true;
                  break scanning;
                }
                throw e;
              }
              examined++;
              after = { id: row.id, time: row.position_time };
              if (item === undefined) continue;
              if (unread === INBOX_UNREAD_WINDOW) {
                // A listed unread entry beyond the window.
                more = true;
                break scanning;
              }
              unread++;
            }
            if (batch.length <= size && more === null) more = false;
          }
          const value = { unread, more };
          validateManagedModel("InboxUnread", value);
          return value;
        })
        .catch(capacity);
    },

    /**
     * POST /api/v1/me/inbox/{entryId}/read: marks one of the caller's own
     * entries read (an already read entry stays as it is). Another person's
     * entry and an unknown id are the same `not-found`.
     */
    markRead({ actor, entryId, apiKey = false }) {
      requireInboxActor(actor, apiKey);
      requireUuid(entryId);
      return c.store.transaction(async (tx) => {
        await c.authenticate(tx, actor);
        // `unread` is the entry before this statement (a subquery in
        // RETURNING reads the statement's snapshot, not the update).
        const { rows: found } = await tx.query(
          `UPDATE public.notification_entries
              SET read_at=COALESCE(read_at, clock_timestamp())
            WHERE id=$1 AND recipient_id=$2
           RETURNING id,
                     (SELECT o.read_at IS NULL
                        FROM public.notification_entries o
                       WHERE o.id=$1) AS unread`,
          [entryId, actor.id],
        );
        if (!found.length) throw new StoreError("not-found");
        // DG-339: the caller's other pages learn that an entry turned read.
        if (found[0].unread === true) inboxChanged(tx, [actor.id]);
        return null;
      });
    },

    /** POST /api/v1/me/inbox/read-all: every entry of the caller created up to now. */
    markAllRead({ actor, apiKey = false }) {
      requireInboxActor(actor, apiKey);
      return c.store.transaction(async (tx) => {
        await c.authenticate(tx, actor);
        const { rowCount } = await tx.query(
          `UPDATE public.notification_entries
              SET read_at=clock_timestamp()
            WHERE recipient_id=$1 AND read_at IS NULL
              AND created_at <= clock_timestamp()`,
          [actor.id],
        );
        // DG-339: announced only when some entry turned read.
        if (rowCount > 0) inboxChanged(tx, [actor.id]);
        return null;
      });
    },

    /**
     * GET /api/v1/documents/{documentId}/watch (DG-210): the caller's choice
     * for one document they may comment on: `watch`, `mute` or `default`
     * (no row). A document they may not read is `not-found`. `apiKey` as
     * for the inbox: only the MCP inbox adapter passes it (DG-335).
     */
    watch({ actor, documentId, apiKey = false }) {
      requireInboxActor(actor, apiKey);
      requireUuid(documentId);
      return c.store.read(async (tx) => {
        const state = await c.authenticate(tx, actor);
        await commentAccess(sources, tx, actor, state, documentId);
        return watchState(tx, actor, documentId);
      });
    },

    /**
     * PUT /api/v1/documents/{documentId}/watch: sets the caller's choice;
     * `default` removes it. Returns the stored choice.
     */
    setWatch({ actor, documentId, state: value, apiKey = false }) {
      requireInboxActor(actor, apiKey);
      requireUuid(documentId);
      if (!WATCH_STATES.includes(value)) throw new StoreError("invalid-input");
      return c.store.transaction(async (tx) => {
        const state = await c.authenticate(tx, actor);
        await commentAccess(sources, tx, actor, state, documentId);
        if (value === "default")
          await tx.query(
            `DELETE FROM public.asset_watches
              WHERE document_id=$1 AND subject_id=$2`,
            [documentId, actor.id],
          );
        else
          await tx.query(
            `INSERT INTO public.asset_watches (document_id, subject_id, state)
             VALUES ($1, $2, $3)
             ON CONFLICT (document_id, subject_id)
             DO UPDATE SET state=EXCLUDED.state, updated_at=clock_timestamp()`,
            [documentId, actor.id, value],
          );
        return watchState(tx, actor, documentId);
      });
    },

    /**
     * GET /api/v1/me/notification-settings: the event kinds switched off and,
     * DG-150, the email choice and whether change email can go at all.
     */
    settings({ actor, apiKey = false }) {
      requireInboxActor(actor, apiKey);
      return c.store.read(async (tx) => {
        await c.authenticate(tx, actor);
        return settingsOf(tx, actor, emailAvailable);
      });
    },

    /**
     * PUT /api/v1/me/notification-settings: replaces the switched-off kinds
     * (each one of NOTIFICATION_EVENTS, no repeats) and, DG-150, sets the
     * email choice when `email` is given (one of EMAIL_MODES; absent keeps
     * it). Choosing `daily` starts the summary window now; choosing it again
     * keeps the window. A choice is kept while change email is unavailable,
     * so it applies once the deployment sends mail.
     */
    setSettings({ actor, offEvents, email, apiKey = false }) {
      requireInboxActor(actor, apiKey);
      if (
        !Array.isArray(offEvents) ||
        offEvents.some((e) => !NOTIFICATION_EVENTS.includes(e)) ||
        new Set(offEvents).size !== offEvents.length ||
        (email !== undefined && !EMAIL_MODES.includes(email))
      )
        throw new StoreError("invalid-input");
      const ordered = NOTIFICATION_EVENTS.filter((e) => offEvents.includes(e));
      return c.store.transaction(async (tx) => {
        await c.authenticate(tx, actor);
        if (email === undefined)
          await tx.query(
            `INSERT INTO public.notification_settings (subject_id, off_events)
             VALUES ($1, $2::text[])
             ON CONFLICT (subject_id)
             DO UPDATE SET off_events=EXCLUDED.off_events,
                           updated_at=clock_timestamp()`,
            [actor.id, ordered],
          );
        else {
          if (!(await historySchema(tx)).notificationEmail)
            throw new StoreError("store-unavailable");
          await tx.query(
            `INSERT INTO public.notification_settings
                    (subject_id, off_events, email_mode, digest_through)
             VALUES ($1, $2::text[], $3,
                     CASE WHEN $3=$4 THEN clock_timestamp() END)
             ON CONFLICT (subject_id)
             DO UPDATE SET off_events=EXCLUDED.off_events,
                           email_mode=EXCLUDED.email_mode,
                           digest_through=CASE
                             WHEN EXCLUDED.email_mode=$4
                              AND notification_settings.email_mode<>$4
                             THEN clock_timestamp()
                             ELSE notification_settings.digest_through END,
                           updated_at=clock_timestamp()`,
            // The mode as a parameter: no quoted literal, so the grant
            // check (managed-db-roles) reads every column the upsert sets.
            [actor.id, ordered, email, "daily"],
          );
        }
        return settingsOf(tx, actor, emailAvailable);
      });
    },
  });
}

/** DG-210 watch choices; `default` is the absence of a row. */
export const WATCH_STATES = Object.freeze(["watch", "mute", "default"]);

async function watchState(tx, actor, documentId) {
  const { rows } = await tx.query(
    `SELECT state FROM public.asset_watches
      WHERE document_id=$1 AND subject_id=$2`,
    [documentId, actor.id],
  );
  const value = { state: rows[0]?.state ?? "default" };
  validateManagedModel("DocumentWatch", value);
  return value;
}

async function settingsOf(tx, actor, emailAvailable) {
  const email = (await historySchema(tx)).notificationEmail;
  const { rows } = await tx.query(
    `SELECT off_events${email ? ", email_mode" : ""}
       FROM public.notification_settings WHERE subject_id=$1`,
    [actor.id],
  );
  const off = rows[0]?.off_events ?? [];
  const value = {
    offEvents: NOTIFICATION_EVENTS.filter((e) => off.includes(e)),
    email: rows[0]?.email_mode ?? "off",
    emailAvailable,
  };
  validateManagedModel("NotificationSettings", value);
  return value;
}
