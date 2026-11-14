import { StoreError } from "../store-errors.mjs";

/**
 * DG-312 announcement emails (migration 070): announcements, their batches
 * of recipients and administrators' tests. Nothing here decides who may do
 * what: the announcement services authenticate and authorize first.
 * Recipients are subject ids chosen here from the people store, never from a
 * request.
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const FINGERPRINT = /^[0-9a-f]{64}$/;
const VERSION = /^[a-zA-Z0-9._+-]{1,128}$/;
const BATCH_STATUSES = new Set(["sent", "failed", "uncertain"]);
const REASONS = new Set([
  "unavailable",
  "refused",
  "no-address",
  "consent-required",
  "directory-sign-in-required",
]);
const TEST_STATUSES = new Set(["sent", "failed", "uncertain"]);
/** Other people per batch (BCC); the sender is the To of every message. */
export const ANNOUNCEMENT_BATCH_SIZE = 99;
const bad = () => {
  throw new StoreError("invalid-input");
};
const uuid = (value) =>
  typeof value === "string" && UUID.test(value) ? value.toLowerCase() : bad();
const time = (value) =>
  value instanceof Date && Number.isFinite(+value) ? value : bad();
const count = (value, max) =>
  Number.isSafeInteger(value) && value >= 0 && value <= max ? value : bad();
const text = (value, max) =>
  typeof value === "string" && value.length >= 1 && [...value].length <= max
    ? value
    : bad();
const fingerprint = (value) =>
  typeof value === "string" && FINGERPRINT.test(value) ? value : bad();
const release = (value) =>
  value === null
    ? null
    : typeof value === "string" && VERSION.test(value)
      ? value
      : bad();
const uuids = (values, max) =>
  Array.isArray(values) && values.length <= max ? values.map(uuid) : bad();
const iso = (value) => (value == null ? null : new Date(value).toISOString());

function announcementRow(row) {
  return {
    id: row.id,
    tenantId: row.tenant_id,
    senderId: row.sender_id,
    senderName: row.sender_name,
    fingerprint: row.fingerprint,
    subject: row.subject,
    body: row.body,
    releaseVersion: row.release_version ?? null,
    recipientCount: row.recipient_count,
    createdAt: iso(row.created_at),
    sentAt: iso(row.sent_at),
  };
}

function batchRow(row) {
  return {
    announcementId: row.announcement_id,
    position: row.position,
    recipientIds: row.recipient_ids,
    // Batch 0's message also goes to the sender (To).
    people: row.recipient_ids.length + (row.position === 0 ? 1 : 0),
    status: row.status,
    attempts: row.attempts,
    addressed: row.addressed ?? null,
    skipped: row.skipped ?? null,
    reason: row.reason ?? null,
    claimedAt: iso(row.claimed_at),
    finishedAt: iso(row.finished_at),
  };
}

const COLUMNS =
  "a.id,a.tenant_id,a.sender_id,s.display_name AS sender_name,a.fingerprint,a.subject,a.body,a.release_version,a.recipient_count,a.created_at,a.sent_at";
const FROM = "announcements a JOIN subjects s ON s.id=a.sender_id";
const BATCH_COLUMNS =
  "b.announcement_id,b.position,b.recipient_ids,b.status,b.attempts,b.addressed,b.skipped,b.reason,b.claimed_at,b.finished_at";
// Everyone an announcement goes to: signed in at least once, or holding an
// active invitation, and not suspended.
const RECIPIENT =
  "s.tenant_id=$1 AND s.suspended_at IS NULL AND (s.last_sign_in_at IS NOT NULL OR EXISTS(SELECT 1 FROM subject_invitations i WHERE i.subject_id=s.id AND i.cancelled_at IS NULL))";

export function announcementRepositories(tx) {
  async function one(where, values) {
    const row = (
      await tx.query(`SELECT ${COLUMNS} FROM ${FROM} WHERE ${where}`, values)
    ).rows[0];
    return row ? announcementRow(row) : null;
  }
  async function batchesOf(ids) {
    if (!ids.length) return [];
    return (
      await tx.query(
        `SELECT ${BATCH_COLUMNS} FROM announcement_batches b WHERE b.announcement_id=ANY($1::uuid[]) ORDER BY b.announcement_id,b.position`,
        [ids],
      )
    ).rows.map(batchRow);
  }
  return {
    announcements: {
      /**
       * Serializes the tenant's announcement sends and one administrator's
       * tests (the idempotency check, the duplicate guard and the test limit)
       * for the rest of the transaction.
       */
      async lock({ tenantId, scope }) {
        tx.write();
        await tx.query(
          "SELECT pg_advisory_xact_lock(hashtextextended($1, 0))",
          [`atlas.announcements:${uuid(tenantId)}:${uuid(scope)}`],
        );
      },
      /**
       * How many people an announcement from `senderId` goes to: everyone
       * else it reaches, plus the sender (the To of every message).
       */
      async recipientCount({ tenantId, senderId }) {
        const others = (
          await tx.query(
            `SELECT count(*)::int AS n FROM subjects s WHERE ${RECIPIENT} AND s.id<>$2`,
            [uuid(tenantId), uuid(senderId)],
          )
        ).rows[0].n;
        return Number(others) + 1;
      },
      /** The subject ids an announcement goes to besides `senderId`, by id. */
      async recipientIds({ tenantId, senderId }) {
        return (
          await tx.query(
            `SELECT s.id FROM subjects s WHERE ${RECIPIENT} AND s.id<>$2 ORDER BY s.id`,
            [uuid(tenantId), uuid(senderId)],
          )
        ).rows.map((row) => row.id);
      },
      /**
       * `{subjectId: objectId}` of the people `ids` still not suspended (a
       * person suspended after the announcement was created is left out).
       */
      async objectIds({ tenantId, ids }) {
        const rows = (
          await tx.query(
            "SELECT s.id,s.object_id FROM subjects s WHERE s.tenant_id=$1 AND s.id=ANY($2::uuid[]) AND s.suspended_at IS NULL",
            [uuid(tenantId), uuids(ids, ANNOUNCEMENT_BATCH_SIZE + 1)],
          )
        ).rows;
        return new Map(rows.map((row) => [row.id, row.object_id]));
      },
      async findByKey({ senderId, idempotencyKey }) {
        return one("a.sender_id=$1 AND a.idempotency_key=$2", [
          uuid(senderId),
          uuid(idempotencyKey),
        ]);
      },
      /** The newest announcement of this draft created since `since`, else null. */
      async findRecent({ tenantId, fingerprint: print, since }) {
        return one(
          "a.tenant_id=$1 AND a.fingerprint=$2 AND a.created_at>$3 ORDER BY a.created_at DESC LIMIT 1",
          [uuid(tenantId), fingerprint(print), time(since)],
        );
      },
      async get({ tenantId, id }) {
        return one("a.tenant_id=$1 AND a.id=$2", [uuid(tenantId), uuid(id)]);
      },
      /** The newest `limit` announcements of the tenant, newest first. */
      async list({ tenantId, limit }) {
        return (
          await tx.query(
            `SELECT ${COLUMNS} FROM ${FROM} WHERE a.tenant_id=$1 ORDER BY a.created_at DESC,a.id DESC LIMIT $2`,
            [uuid(tenantId), count(limit, 200)],
          )
        ).rows.map(announcementRow);
      },
      /** The batches of the announcements `ids`, by announcement and position. */
      async batches({ ids }) {
        return batchesOf(uuids(ids, 200));
      },
      /**
       * Records a new announcement and its batches (`batches`: one array of
       * subject ids per batch, at most ANNOUNCEMENT_BATCH_SIZE each), all
       * pending.
       */
      async create({
        id,
        tenantId,
        senderId,
        idempotencyKey,
        fingerprint: print,
        subject,
        body,
        releaseVersion,
        recipientCount,
        batches,
        now,
      }) {
        tx.write();
        if (
          !Array.isArray(batches) ||
          batches.length < 1 ||
          batches.length > 100000
        )
          bad();
        await tx.query(
          "INSERT INTO announcements(id,tenant_id,sender_id,idempotency_key,fingerprint,subject,body,release_version,recipient_count,created_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)",
          [
            uuid(id),
            uuid(tenantId),
            uuid(senderId),
            uuid(idempotencyKey),
            fingerprint(print),
            text(subject, 255),
            text(body, 10000),
            release(releaseVersion),
            count(recipientCount, 1000000),
            time(now),
          ],
        );
        for (const [position, ids] of batches.entries())
          await tx.query(
            "INSERT INTO announcement_batches(announcement_id,position,recipient_ids) VALUES($1,$2,$3::uuid[])",
            [uuid(id), position, uuids(ids, ANNOUNCEMENT_BATCH_SIZE)],
          );
      },
      /**
       * Claims one batch for sending when its status is one of `from`
       * (`pending`, and for a retry `failed`): the batch, else null (someone
       * else claimed it, or it already ended).
       */
      async claimBatch({ announcementId, position, from, actorId, at }) {
        tx.write();
        const statuses = Array.isArray(from)
          ? from.filter((s) => s === "pending" || s === "failed")
          : bad();
        if (!statuses.length) bad();
        const row = (
          await tx.query(
            `UPDATE announcement_batches SET attempts=attempts+1,reason=NULL,claimed_by=$4,claimed_at=$5,finished_at=NULL,status='sending' WHERE announcement_id=$1 AND position=$2 AND status=ANY($3::text[]) RETURNING ${BATCH_COLUMNS.replaceAll("b.", "")}`,
            [
              uuid(announcementId),
              count(position, 99999),
              statuses,
              uuid(actorId),
              time(at),
            ],
          )
        ).rows[0];
        return row ? batchRow(row) : null;
      },
      /**
       * Ends a batch this claim (`at`) holds: `sent` (with the counts),
       * `failed` (with a reason; a retry may claim it again) or `uncertain`.
       * True when the claim still held.
       */
      async finishBatch({
        announcementId,
        position,
        at,
        status,
        addressed = null,
        skipped = null,
        reason = null,
        now,
      }) {
        tx.write();
        if (!BATCH_STATUSES.has(status)) bad();
        if ((status === "failed") !== (reason !== null)) bad();
        if (reason !== null && !REASONS.has(reason)) bad();
        const result = await tx.query(
          "UPDATE announcement_batches SET status=$4,addressed=$5,skipped=$6,reason=$7,finished_at=$8 WHERE announcement_id=$1 AND position=$2 AND claimed_at=$3 AND status='sending'",
          [
            uuid(announcementId),
            count(position, 99999),
            time(at),
            status,
            addressed === null ? null : count(addressed, 1000),
            skipped === null ? null : count(skipped, 1000),
            reason,
            time(now),
          ],
        );
        return result.rowCount === 1;
      },
      /**
       * Marks every still pending batch of the announcement failed with
       * `reason` (a stop before they were tried; a retry may claim them).
       */
      async failPending({ announcementId, reason, now }) {
        tx.write();
        if (!REASONS.has(reason)) bad();
        await tx.query(
          "UPDATE announcement_batches SET status='failed',reason=$2,finished_at=$3 WHERE announcement_id=$1 AND status='pending'",
          [uuid(announcementId), reason, time(now)],
        );
      },
      /** Records when the last batch left, once every batch is sent. */
      async markSent({ announcementId, now }) {
        tx.write();
        await tx.query(
          "UPDATE announcements SET sent_at=$2 WHERE id=$1 AND sent_at IS NULL AND NOT EXISTS(SELECT 1 FROM announcement_batches b WHERE b.announcement_id=$1 AND b.status<>'sent')",
          [uuid(announcementId), time(now)],
        );
      },
    },
    announcementTests: {
      /** How many tests the administrator started since `since`. */
      async countSince({ tenantId, senderId, since }) {
        return Number(
          (
            await tx.query(
              "SELECT count(*)::int AS n FROM announcement_tests t WHERE t.tenant_id=$1 AND t.sender_id=$2 AND t.created_at>$3",
              [uuid(tenantId), uuid(senderId), time(since)],
            )
          ).rows[0].n,
        );
      },
      /** Whether the administrator was sent a test of this draft. */
      async tested({ tenantId, senderId, fingerprint: print }) {
        return (
          (
            await tx.query(
              "SELECT 1 FROM announcement_tests t WHERE t.tenant_id=$1 AND t.sender_id=$2 AND t.fingerprint=$3 AND t.status='sent' LIMIT 1",
              [uuid(tenantId), uuid(senderId), fingerprint(print)],
            )
          ).rows.length === 1
        );
      },
      async create({ id, tenantId, senderId, fingerprint: print, now }) {
        tx.write();
        await tx.query(
          "INSERT INTO announcement_tests(id,tenant_id,sender_id,fingerprint,created_at) VALUES($1,$2,$3,$4,$5)",
          [
            uuid(id),
            uuid(tenantId),
            uuid(senderId),
            fingerprint(print),
            time(now),
          ],
        );
      },
      async finish({ id, status }) {
        tx.write();
        if (!TEST_STATUSES.has(status)) bad();
        await tx.query(
          "UPDATE announcement_tests SET status=$2 WHERE id=$1 AND status='sending'",
          [uuid(id), status],
        );
      },
    },
  };
}
