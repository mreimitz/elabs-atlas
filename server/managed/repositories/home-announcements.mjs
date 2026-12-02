import { StoreError } from "../store-errors.mjs";

/**
 * DG-494 (the home-announcement migration): the announcements shown on
 * Home and each person's dismissals. A row is either a marked email
 * (`announcementId` names its `announcements` row) or a Home-only
 * announcement (`announcementId` null, no `announcements` row at all), so
 * the DG-312 announcement tables and their queries never see a Home-only
 * save. Nothing here decides who may do what: the announcement services
 * authenticate and authorize first.
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const FINGERPRINT = /^[0-9a-f]{64}$/;
const bad = () => {
  throw new StoreError("invalid-input");
};
const uuid = (value) =>
  typeof value === "string" && UUID.test(value) ? value.toLowerCase() : bad();
const time = (value) =>
  value instanceof Date && Number.isFinite(+value) ? value : bad();
const text = (value, max) =>
  typeof value === "string" && value.length >= 1 && [...value].length <= max
    ? value
    : bad();
const fingerprint = (value) =>
  typeof value === "string" && FINGERPRINT.test(value) ? value : bad();
const iso = (value) => (value == null ? null : new Date(value).toISOString());

function homeRow(row) {
  return {
    id: row.id,
    tenantId: row.tenant_id,
    senderId: row.sender_id,
    fingerprint: row.fingerprint,
    subject: row.subject,
    body: row.body,
    homeUntil: iso(row.home_until),
    createdAt: iso(row.created_at),
    announcementId: row.announcement_id ?? null,
  };
}

const COLUMNS =
  "h.id,h.tenant_id,h.sender_id,h.fingerprint,h.subject,h.body,h.home_until,h.created_at,h.announcement_id";

export function homeAnnouncementRepositories(tx) {
  async function one(where, values) {
    const row = (
      await tx.query(
        `SELECT ${COLUMNS} FROM home_announcements h WHERE ${where}`,
        values,
      )
    ).rows[0];
    return row ? homeRow(row) : null;
  }
  return {
    homeAnnouncements: {
      /** The Home announcement `senderId` recorded under `idempotencyKey`, else null. */
      async findByKey({ senderId, idempotencyKey }) {
        return one("h.sender_id=$1 AND h.idempotency_key=$2", [
          uuid(senderId),
          uuid(idempotencyKey),
        ]);
      },
      async get({ tenantId, id }) {
        return one("h.tenant_id=$1 AND h.id=$2", [uuid(tenantId), uuid(id)]);
      },
      /**
       * Records a Home announcement shown until `homeUntil` (a Date after
       * `now`): a marked email names its announcement (`announcementId`), a
       * Home-only save passes null.
       */
      async create({
        id,
        tenantId,
        senderId,
        idempotencyKey,
        fingerprint: print,
        subject,
        body,
        homeUntil,
        announcementId = null,
        now,
      }) {
        tx.write();
        await tx.query(
          "INSERT INTO home_announcements(id,tenant_id,sender_id,idempotency_key,fingerprint,subject,body,home_until,created_at,announcement_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)",
          [
            uuid(id),
            uuid(tenantId),
            uuid(senderId),
            uuid(idempotencyKey),
            fingerprint(print),
            text(subject, 255),
            text(body, 10000),
            time(homeUntil),
            time(now),
            announcementId === null ? null : uuid(announcementId),
          ],
        );
      },
      /**
       * The announcement Home shows `subjectId` at `now`: the tenant's
       * newest whose `homeUntil` is after `now`, as `{id, subject, body,
       * dismissed}` (`dismissed`: this person dismissed it), else null.
       */
      async current({ tenantId, subjectId, now }) {
        const row = (
          await tx.query(
            "SELECT h.id,h.subject,h.body,EXISTS(SELECT 1 FROM home_announcement_dismissals d WHERE d.subject_id=$2 AND d.home_announcement_id=h.id) AS dismissed FROM home_announcements h WHERE h.tenant_id=$1 AND h.home_until>$3 ORDER BY h.created_at DESC,h.id DESC LIMIT 1",
            [uuid(tenantId), uuid(subjectId), time(now)],
          )
        ).rows[0];
        return row
          ? {
              id: row.id,
              subject: row.subject,
              body: row.body,
              dismissed: row.dismissed === true,
            }
          : null;
      },
      /**
       * Records that `subjectId` dismissed the Home announcement `id` (once;
       * a repeat changes nothing). False when the tenant has no Home
       * announcement `id`.
       */
      async dismiss({ tenantId, subjectId, id }) {
        tx.write();
        const found = await tx.query(
          "SELECT 1 FROM home_announcements h WHERE h.tenant_id=$1 AND h.id=$2",
          [uuid(tenantId), uuid(id)],
        );
        if (!found.rows.length) return false;
        await tx.query(
          "INSERT INTO home_announcement_dismissals(subject_id,home_announcement_id) VALUES($1,$2) ON CONFLICT DO NOTHING",
          [uuid(subjectId), uuid(id)],
        );
        return true;
      },
    },
  };
}
