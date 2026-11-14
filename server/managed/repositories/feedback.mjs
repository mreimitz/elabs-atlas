import { StoreError } from "../store-errors.mjs";

/**
 * DG-308 user feedback (migration 066): submissions, their screenshots and
 * the tenant's filing settings. DG-309 (migration 067): the release that
 * fixed a submission and the fix notice email sent about it. Nothing here decides who may do what: the
 * feedback services authenticate and authorize first.
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SEALED = /^[A-Za-z0-9_-]{64,22000}$/;
const bad = () => {
  throw new StoreError("invalid-input");
};
const uuid = (value) =>
  typeof value === "string" && UUID.test(value) ? value.toLowerCase() : bad();
const time = (value) =>
  value instanceof Date && Number.isFinite(+value) ? value : bad();
const count = (value, max) =>
  Number.isSafeInteger(value) && value >= 1 && value <= max ? value : bad();
const text = (value, max) =>
  typeof value === "string" && value.length <= max ? value : bad();
const VERSION = /^[a-zA-Z0-9._+-]{1,128}$/;
const version = (value) =>
  typeof value === "string" && VERSION.test(value) ? value : bad();
const uuids = (values, max) =>
  Array.isArray(values) && values.length <= max
    ? [...new Set(values.map(uuid))]
    : bad();
const iso = (value) => (value == null ? null : new Date(value).toISOString());

/** The columns of a feedback row every read returns (no screenshot bytes). */
const COLUMNS =
  "f.id,f.tenant_id,f.submitter_id,s.display_name AS submitter_name,f.kind,f.title,f.context,f.marks,f.status,f.screenshot_path,f.repository,f.issue_requested_at,f.issue_number,f.issue_url,f.attempts,f.next_attempt_at,f.last_error,f.github_checked_at,f.created_at,f.updated_at,f.fingerprint,f.fixed_in_version,f.fixed_at,f.fix_emailed_at";
const FROM = "feedback f JOIN subjects s ON s.id=f.submitter_id";

function feedbackRow(row) {
  return {
    id: row.id,
    tenantId: row.tenant_id,
    submitterId: row.submitter_id,
    submitterName: row.submitter_name,
    kind: row.kind,
    title: row.title,
    context: row.context,
    marks: row.marks,
    status: row.status,
    screenshotPath: row.screenshot_path,
    repository: row.repository,
    issueRequestedAt: iso(row.issue_requested_at),
    issueNumber: row.issue_number,
    issueUrl: row.issue_url,
    attempts: row.attempts,
    nextAttemptAt: iso(row.next_attempt_at),
    lastError: row.last_error,
    githubCheckedAt: iso(row.github_checked_at),
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
    fingerprint: row.fingerprint,
    fixedInVersion: row.fixed_in_version ?? null,
    fixedAt: iso(row.fixed_at),
    fixEmailedAt: iso(row.fix_emailed_at),
  };
}

export function feedbackRepositories(tx) {
  async function one(where, values) {
    const row = (
      await tx.query(`SELECT ${COLUMNS} FROM ${FROM} WHERE ${where}`, values)
    ).rows[0];
    return row ? feedbackRow(row) : null;
  }
  return {
    feedback: {
      /**
       * Serializes one person's submissions (the rate limit and the
       * idempotency check) for the rest of the transaction.
       */
      async lockSubmitter({ submitterId }) {
        tx.write();
        await tx.query(
          "SELECT pg_advisory_xact_lock(hashtextextended($1, 0))",
          [`atlas.feedback.submit:${uuid(submitterId)}`],
        );
      },
      /** How many submissions the person made since `since`. */
      async countSince({ tenantId, submitterId, since }) {
        return Number(
          (
            await tx.query(
              "SELECT count(*)::int AS n FROM feedback WHERE tenant_id=$1 AND submitter_id=$2 AND created_at>$3",
              [uuid(tenantId), uuid(submitterId), time(since)],
            )
          ).rows[0].n,
        );
      },
      async findByKey({ tenantId, submitterId, idempotencyKey }) {
        return one(
          "f.tenant_id=$1 AND f.submitter_id=$2 AND f.idempotency_key=$3",
          [uuid(tenantId), uuid(submitterId), uuid(idempotencyKey)],
        );
      },
      async get({ tenantId, id }) {
        return one("f.tenant_id=$1 AND f.id=$2", [uuid(tenantId), uuid(id)]);
      },
      /** A new submission and its screenshot; due for filing at once. */
      async insert({
        id,
        tenantId,
        submitterId,
        idempotencyKey,
        fingerprint,
        kind,
        title,
        context,
        marks,
        bytes,
        now,
      }) {
        tx.write();
        if (!Buffer.isBuffer(bytes)) bad();
        await tx.query(
          "INSERT INTO feedback(id,tenant_id,submitter_id,idempotency_key,fingerprint,kind,title,context,marks,next_attempt_at,created_at,updated_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9::jsonb,$10,$10,$10)",
          [
            uuid(id),
            uuid(tenantId),
            uuid(submitterId),
            uuid(idempotencyKey),
            text(fingerprint, 64),
            text(kind, 16),
            text(title, 200),
            JSON.stringify(context),
            JSON.stringify(marks),
            time(now),
          ],
        );
        await tx.query(
          "INSERT INTO feedback_screenshots(feedback_id,bytes) VALUES($1,$2)",
          [id, bytes],
        );
        return this.get({ tenantId, id });
      },
      /** The person's newest submissions, at most `limit`. */
      async listMine({ tenantId, submitterId, limit }) {
        return (
          await tx.query(
            `SELECT ${COLUMNS} FROM ${FROM} WHERE f.tenant_id=$1 AND f.submitter_id=$2 ORDER BY f.created_at DESC,f.id DESC LIMIT $3`,
            [uuid(tenantId), uuid(submitterId), count(limit, 100)],
          )
        ).rows.map(feedbackRow);
      },
      /**
       * Every submission, newest first, after `position`
       * (`{createdAt, id}` of the last row of the previous page). Reads
       * `limit + 1` rows so the caller knows whether a page follows.
       */
      async listAll({ tenantId, position, limit }) {
        const values = [uuid(tenantId), count(limit, 100) + 1];
        let after = "";
        if (position !== null) {
          values.push(time(new Date(position.createdAt)), uuid(position.id));
          after = " AND (f.created_at,f.id)<($3,$4)";
        }
        return (
          await tx.query(
            `SELECT ${COLUMNS} FROM ${FROM} WHERE f.tenant_id=$1${after} ORDER BY f.created_at DESC,f.id DESC LIMIT $2`,
            values,
          )
        ).rows.map(feedbackRow);
      },
      /** `{submitterId, bytes}` of a submission's PNG, or null. */
      async screenshot({ tenantId, id }) {
        const row = (
          await tx.query(
            "SELECT f.submitter_id,b.bytes FROM feedback f JOIN feedback_screenshots b ON b.feedback_id=f.id WHERE f.tenant_id=$1 AND f.id=$2",
            [uuid(tenantId), uuid(id)],
          )
        ).rows[0];
        return row ? { submitterId: row.submitter_id, bytes: row.bytes } : null;
      },
      /**
       * Claims up to `limit` submissions due for filing: locked with
       * row locks that skip locked rows (another replica's claim is skipped, never
       * waited for), then leased until `leaseUntil` and counted as an
       * attempt, so after this commits no other worker takes them until
       * the lease ends.
       */
      async claimDue({ tenantId, now, leaseUntil, limit }) {
        tx.write();
        const ids = (
          await tx.query(
            "SELECT id FROM feedback WHERE tenant_id=$1 AND status IN ('saved','failed') AND next_attempt_at IS NOT NULL AND next_attempt_at<=$2 AND (lease_until IS NULL OR lease_until<=$2) ORDER BY next_attempt_at,id LIMIT $3 FOR UPDATE SKIP LOCKED",
            [uuid(tenantId), time(now), count(limit, 100)],
          )
        ).rows.map((row) => row.id);
        if (!ids.length) return [];
        await tx.query(
          "UPDATE feedback SET next_attempt_at=$2,lease_until=$2,attempts=attempts+1,updated_at=clock_timestamp() WHERE id=ANY($1::uuid[])",
          [ids, time(leaseUntil)],
        );
        return (
          await tx.query(
            `SELECT ${COLUMNS} FROM ${FROM} WHERE f.id=ANY($1::uuid[]) ORDER BY f.created_at,f.id`,
            [ids],
          )
        ).rows.map(feedbackRow);
      },
      /** The PNG bytes of a claimed submission. */
      async screenshotBytes({ id }) {
        const row = (
          await tx.query(
            "SELECT bytes FROM feedback_screenshots WHERE feedback_id=$1",
            [uuid(id)],
          )
        ).rows[0];
        return row ? row.bytes : null;
      },
      /** The screenshot is committed at `path` in `repository`. */
      async recordScreenshot({ id, repository, path }) {
        tx.write();
        await tx.query(
          "UPDATE feedback SET screenshot_path=$2,repository=$3,issue_requested_at=NULL,updated_at=clock_timestamp() WHERE id=$1 AND issue_number IS NULL",
          [uuid(id), text(path, 200), text(repository, 140)],
        );
      },
      /** The issue is about to be created (a lost answer is looked up later). */
      async recordIssueRequested({ id, at }) {
        tx.write();
        await tx.query(
          "UPDATE feedback SET issue_requested_at=$2,updated_at=clock_timestamp() WHERE id=$1 AND issue_number IS NULL",
          [uuid(id), time(at)],
        );
      },
      /** Filed: the issue exists. Ends automatic attempts. */
      async recordIssue({ id, number, url, now }) {
        tx.write();
        await tx.query(
          "UPDATE feedback SET issue_number=$2,issue_url=$3,last_error=NULL,next_attempt_at=NULL,lease_until=NULL,github_checked_at=$4,updated_at=clock_timestamp(),status='filed' WHERE id=$1 AND issue_number IS NULL",
          [uuid(id), count(number, 2147483647), text(url, 400), time(now)],
        );
      },
      /** An attempt failed: `failed`, the safe message, the next attempt (or none). */
      async recordFailure({ id, error, nextAttemptAt }) {
        tx.write();
        await tx.query(
          "UPDATE feedback SET last_error=$2,next_attempt_at=$3,lease_until=NULL,updated_at=clock_timestamp(),status='failed' WHERE id=$1 AND issue_number IS NULL",
          [
            uuid(id),
            text(error, 200),
            nextAttemptAt === null ? null : time(nextAttemptAt),
          ],
        );
      },
      /**
       * Not filed for lack of settings: the lease is given back and the
       * attempt not counted, so the row is filed once settings appear.
       */
      async releaseClaim({ id, attempts }) {
        tx.write();
        await tx.query(
          "UPDATE feedback SET attempts=$2,next_attempt_at=created_at,lease_until=NULL,updated_at=clock_timestamp() WHERE id=$1 AND issue_number IS NULL",
          [
            uuid(id),
            Number.isSafeInteger(attempts) && attempts >= 0 ? attempts : bad(),
          ],
        );
      },
      /** A filed issue's GitHub state as read at `now`. */
      async recordState({ id, state, now }) {
        tx.write();
        await tx.query(
          "UPDATE feedback SET status=$2,github_checked_at=$3,updated_at=CASE WHEN status=$2 THEN updated_at ELSE clock_timestamp() END WHERE id=$1 AND issue_number IS NOT NULL",
          [uuid(id), state === "closed" ? "closed" : "filed", time(now)],
        );
      },
      /**
       * Resend: an unfiled submission is due now, with a fresh backoff. A row
       * a worker holds is left alone: that attempt is already under way.
       */
      async scheduleNow({ tenantId, id, now }) {
        tx.write();
        await tx.query(
          "UPDATE feedback SET next_attempt_at=$3,attempts=0,updated_at=clock_timestamp() WHERE tenant_id=$1 AND id=$2 AND issue_number IS NULL AND (lease_until IS NULL OR lease_until<=$3)",
          [uuid(tenantId), uuid(id), time(now)],
        );
      },
      /**
       * Changed settings: every unfiled submission is due now, fresh backoff;
       * rows a worker holds are left to that attempt.
       */
      async scheduleAllNow({ tenantId, now }) {
        tx.write();
        await tx.query(
          "UPDATE feedback SET next_attempt_at=$2,attempts=0,updated_at=clock_timestamp() WHERE tenant_id=$1 AND status IN ('saved','failed') AND issue_number IS NULL AND (lease_until IS NULL OR lease_until<=$2)",
          [uuid(tenantId), time(now)],
        );
      },

      /**
       * DG-309: marks the named submissions fixed in release `version` at
       * `now`, each at most once (a row already fixed, in this or another
       * release, keeps its mark). Serialized per release, so two replicas
       * starting together mark each row once. Returns the newly marked rows
       * as `{id, submitterId}`.
       */
      async markFixed({ tenantId, ids, version: release, now }) {
        tx.write();
        const named = uuids(ids, 1000);
        await tx.query(
          "SELECT pg_advisory_xact_lock(hashtextextended($1, 0))",
          [`atlas.feedback.release:${uuid(tenantId)}:${version(release)}`],
        );
        if (!named.length) return [];
        return (
          await tx.query(
            "UPDATE feedback SET fixed_in_version=$3,fixed_at=$4,updated_at=clock_timestamp() WHERE tenant_id=$1 AND id=ANY($2::uuid[]) AND fixed_in_version IS NULL RETURNING id,submitter_id",
            [uuid(tenantId), named, version(release), time(now)],
          )
        ).rows.map((row) => ({ id: row.id, submitterId: row.submitter_id }));
      },
      /**
       * DG-309: `{id, kind, title}` of the person's submissions fixed in
       * release `version`, oldest first, at most `limit`.
       */
      async fixedFor({ tenantId, submitterId, version: release, limit }) {
        return (
          await tx.query(
            "SELECT id,kind,title FROM feedback WHERE tenant_id=$1 AND submitter_id=$2 AND fixed_in_version=$3 ORDER BY created_at,id LIMIT $4",
            [
              uuid(tenantId),
              uuid(submitterId),
              version(release),
              count(limit, 100),
            ],
          )
        ).rows.map((row) => ({ id: row.id, kind: row.kind, title: row.title }));
      },
      /**
       * DG-309: the releases with fixed submissions whose fix notice was not
       * emailed yet, newest fix first, at most `limit`:
       * `{version, people, items}`.
       */
      async pendingFixNotices({ tenantId, limit }) {
        return (
          await tx.query(
            "SELECT fixed_in_version AS version,count(DISTINCT submitter_id)::int AS people,count(*)::int AS items FROM feedback WHERE tenant_id=$1 AND fixed_in_version IS NOT NULL AND fix_emailed_at IS NULL GROUP BY fixed_in_version ORDER BY max(fixed_at) DESC,fixed_in_version LIMIT $2",
            [uuid(tenantId), count(limit, 100)],
          )
        ).rows.map((row) => ({
          version: row.version,
          people: Number(row.people),
          items: Number(row.items),
        }));
      },
      /**
       * DG-309: the people with submissions fixed in `version` whose notice
       * was not emailed, in subject order, at most `limit` people:
       * `{subjectId, objectId, displayName, suspended, items:[{id, kind,
       * title}]}`, items oldest first. Reads at most `limit` × 100 rows.
       */
      async fixNoticeRecipients({ tenantId, version: release, limit }) {
        const people = count(limit, 1000);
        const { rows } = await tx.query(
          "SELECT f.id,f.kind,f.title,f.submitter_id,s.object_id,s.display_name,s.suspended_at IS NOT NULL AS suspended FROM feedback f JOIN subjects s ON s.id=f.submitter_id WHERE f.tenant_id=$1 AND f.fixed_in_version=$2 AND f.fix_emailed_at IS NULL AND f.submitter_id IN (SELECT DISTINCT x.submitter_id FROM feedback x WHERE x.tenant_id=$1 AND x.fixed_in_version=$2 AND x.fix_emailed_at IS NULL ORDER BY x.submitter_id LIMIT $3) ORDER BY f.submitter_id,f.created_at,f.id LIMIT $4",
          [uuid(tenantId), version(release), people, people * 100],
        );
        const out = new Map();
        for (const row of rows) {
          if (!out.has(row.submitter_id))
            out.set(row.submitter_id, {
              subjectId: row.submitter_id,
              objectId: row.object_id,
              displayName: row.display_name,
              suspended: row.suspended,
              items: [],
            });
          out
            .get(row.submitter_id)
            .items.push({ id: row.id, kind: row.kind, title: row.title });
        }
        return [...out.values()];
      },
      /**
       * DG-309: claims the fix notice of the named fixed submissions for
       * `actorId` at `at` (only those not emailed yet). Returns the claimed
       * ids; a row another administrator claimed first is not among them.
       */
      async claimFixEmail({ tenantId, ids, actorId, at }) {
        tx.write();
        return (
          await tx.query(
            "UPDATE feedback SET fix_emailed_at=$4,fix_emailed_by=$3,updated_at=clock_timestamp() WHERE tenant_id=$1 AND id=ANY($2::uuid[]) AND fixed_in_version IS NOT NULL AND fix_emailed_at IS NULL RETURNING id",
            [uuid(tenantId), uuids(ids, 1000), uuid(actorId), time(at)],
          )
        ).rows.map((row) => row.id);
      },
      /**
       * DG-309: gives back a claim the email certainly did not use: only rows
       * still claimed by `actorId` at `at`.
       */
      async releaseFixEmail({ tenantId, ids, actorId, at }) {
        tx.write();
        await tx.query(
          "UPDATE feedback SET fix_emailed_at=NULL,fix_emailed_by=NULL,updated_at=clock_timestamp() WHERE tenant_id=$1 AND id=ANY($2::uuid[]) AND fix_emailed_by=$3 AND fix_emailed_at=$4",
          [uuid(tenantId), uuids(ids, 1000), uuid(actorId), time(at)],
        );
      },
    },
    feedbackSettings: {
      /** The tenant's settings row, or null when none was ever saved. */
      async get({ tenantId }) {
        const row = (
          await tx.query(
            "SELECT f.repository,f.sealed_token,f.token_hint,f.version,f.updated_by,s.display_name AS updated_by_name,f.updated_at FROM feedback_settings f LEFT JOIN subjects s ON s.id=f.updated_by WHERE f.tenant_id=$1",
            [uuid(tenantId)],
          )
        ).rows[0];
        if (!row) return null;
        return {
          repository: row.repository,
          sealedToken: row.sealed_token,
          tokenHint: row.token_hint,
          version: String(row.version),
          updatedBy: row.updated_by,
          updatedByName: row.updated_by_name,
          updatedAt: iso(row.updated_at),
        };
      },
      /**
       * Saves the settings if they are still at `expectedVersion` ("0": no
       * row yet). False when another save came first.
       */
      async save({
        tenantId,
        expectedVersion,
        repository,
        sealedToken,
        tokenHint,
        updatedBy,
      }) {
        tx.write();
        if (
          typeof expectedVersion !== "string" ||
          !/^(0|[1-9][0-9]{0,18})$/.test(expectedVersion)
        )
          bad();
        if (sealedToken !== null && !SEALED.test(sealedToken)) bad();
        const values = [
          uuid(tenantId),
          repository === null ? null : text(repository, 140),
          sealedToken,
          tokenHint === null ? null : text(tokenHint, 4),
          uuid(updatedBy),
        ];
        if (expectedVersion === "0")
          return (
            (
              await tx.query(
                "INSERT INTO feedback_settings(tenant_id,repository,sealed_token,token_hint,updated_by) VALUES($1,$2,$3,$4,$5) ON CONFLICT(tenant_id) DO NOTHING",
                values,
              )
            ).rowCount === 1
          );
        return (
          (
            await tx.query(
              "UPDATE feedback_settings SET repository=$2,sealed_token=$3,token_hint=$4,updated_by=$5,version=version+1,updated_at=clock_timestamp() WHERE tenant_id=$1 AND version=$6",
              [...values, expectedVersion],
            )
          ).rowCount === 1
        );
      },
    },
  };
}
