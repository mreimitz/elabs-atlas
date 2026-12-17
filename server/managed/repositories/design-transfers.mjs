import { StoreError } from "../store-errors.mjs";

/**
 * Links that carry a theme package's files outside the model (migration 141, DG-551). The
 * services (design-transfer-services.mjs) decide who may have and use a link; this module stores
 * the rows. Only the hash of a link's token is ever stored or looked up.
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SHA256 = /^[a-f0-9]{64}$/;
/** The file name of a package's description. */
export const BUNDLE_FILE = "bundle";
/** A person's links that work at the same time; one more ends the oldest. */
export const MAX_OPEN_TRANSFERS = 20;
/** Old links of the tenant one new link removes at most. */
const SWEEP = 100;

const bad = () => {
  throw new StoreError("invalid-input");
};
const uuid = (value) =>
  typeof value === "string" && UUID.test(value) ? value : bad();
const sha = (value) =>
  typeof value === "string" && SHA256.test(value) ? value : bad();
const file = (value) => (value === BUNDLE_FILE ? value : sha(value));
const files = (value) =>
  Array.isArray(value) && value.length <= 1000
    ? [...new Set(value.map(file))]
    : bad();
const time = (value) =>
  value instanceof Date && Number.isFinite(+value) ? value : bad();

export function designTransferRepositories(tx) {
  const announce = (id, names) =>
    names.length
      ? tx.query(
          "INSERT INTO design_transfer_files(transfer_id,file) SELECT $1,unnest($2::text[]) ON CONFLICT DO NOTHING",
          [uuid(id), names],
        )
      : null;
  return {
    designTransfers: Object.freeze({
      /**
       * Stores a link and the files it takes or gives. `bundle` is the description's text for a
       * link that gives one. Also deletes links made at `since` or before, and the person's
       * oldest ones past `MAX_OPEN_TRANSFERS`.
       */
      async create({
        id,
        tenantId,
        tokenHash,
        direction,
        subjectId,
        apiKeyId,
        actor,
        files: names,
        bundle = null,
        now,
        since,
        expiresAt,
      }) {
        tx.write();
        if (direction !== "import" && direction !== "export") bad();
        const announced = files(names);
        await tx.query(
          "DELETE FROM design_transfers WHERE id IN (SELECT id FROM design_transfers WHERE tenant_id=$1 AND created_at<=$2 ORDER BY created_at LIMIT $3)",
          [uuid(tenantId), time(since), SWEEP],
        );
        await tx.query(
          "DELETE FROM design_transfers WHERE id IN (SELECT id FROM design_transfers WHERE subject_id=$1 ORDER BY created_at DESC,id OFFSET $2)",
          [uuid(subjectId), MAX_OPEN_TRANSFERS - 1],
        );
        await tx.query(
          "INSERT INTO design_transfers(id,tenant_id,token_hash,direction,subject_id,api_key_id,actor,created_at,expires_at) VALUES($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9)",
          [
            uuid(id),
            tenantId,
            sha(tokenHash),
            direction,
            subjectId,
            uuid(apiKeyId),
            JSON.stringify(actor),
            time(now),
            time(expiresAt),
          ],
        );
        await announce(
          id,
          announced.filter((name) => name !== BUNDLE_FILE),
        );
        if (announced.includes(BUNDLE_FILE))
          await tx.query(
            "INSERT INTO design_transfer_files(transfer_id,file,content) VALUES($1,$2,$3)",
            [id, BUNDLE_FILE, bundle],
          );
      },
      /** The link with this token, while it works: what is needed to check it again; or null. */
      async find({ tokenHash, now }) {
        const row = (
          await tx.query(
            "SELECT id,tenant_id,direction,subject_id,api_key_id,actor,expires_at FROM design_transfers WHERE token_hash=$1 AND expires_at>$2",
            [sha(tokenHash), time(now)],
          )
        ).rows[0];
        return row
          ? Object.freeze({
              id: row.id,
              tenantId: row.tenant_id,
              direction: row.direction,
              subjectId: row.subject_id,
              apiKeyId: row.api_key_id,
              actor: row.actor,
              expiresAt: new Date(row.expires_at),
            })
          : null;
      },
      /** One file of a link, `{ used, content }`, or null when the link does not name it. */
      async file({ id, file: name }) {
        const row = (
          await tx.query(
            "SELECT used_at,content FROM design_transfer_files WHERE transfer_id=$1 AND file=$2",
            [uuid(id), file(name)],
          )
        ).rows[0];
        return row
          ? { used: row.used_at !== null, content: row.content ?? null }
          : null;
      },
      /** Marks a file as used, once; true for the one caller that did. */
      async use({ id, file: name, content = null, now }) {
        tx.write();
        return (
          (
            await tx.query(
              "UPDATE design_transfer_files SET used_at=$3,content=COALESCE($4,content) WHERE transfer_id=$1 AND file=$2 AND used_at IS NULL",
              [uuid(id), file(name), time(now), content],
            )
          ).rowCount === 1
        );
      },
      /** Adds files a link takes; one it already names stays as it is. */
      async announce({ id, files: names }) {
        tx.write();
        await announce(id, files(names));
      },
      /**
       * The description a person sent over their own import link made after `since`: its text, null
       * while it has not arrived, or undefined when there is no such link.
       */
      async bundle({ id, subjectId, apiKeyId, since }) {
        const row = (
          await tx.query(
            "SELECT f.content FROM design_transfers t JOIN design_transfer_files f ON f.transfer_id=t.id AND f.file='bundle' WHERE t.id=$1 AND t.subject_id=$2 AND t.api_key_id=$3 AND t.direction='import' AND t.created_at>$4",
            [uuid(id), uuid(subjectId), uuid(apiKeyId), time(since)],
          )
        ).rows[0];
        return row ? (row.content ?? null) : undefined;
      },
    }),
  };
}
