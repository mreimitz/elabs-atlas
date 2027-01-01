import { StoreError } from "../store-errors.mjs";

/**
 * The link that takes the parts of one Excel or CSV import (migration 188, DG-592). The services
 * (table-import-links.mjs) decide who may have and use one; this module stores the rows. Only the
 * hash of a link's token is ever stored or looked up. Whoever writes here holds the import's row,
 * so no row of a link is locked by itself.
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SHA256 = /^[a-f0-9]{64}$/;
/** Old links of the tenant one new link removes at most. */
const SWEEP = 100;

const bad = () => {
  throw new StoreError("invalid-input");
};
const uuid = (value) =>
  typeof value === "string" && UUID.test(value) ? value : bad();
const sha = (value) =>
  typeof value === "string" && SHA256.test(value) ? value : bad();
const time = (value) =>
  value instanceof Date && Number.isFinite(+value) ? value : bad();

export function tableImportLinkRepositories(tx) {
  return {
    tableImportLinks: Object.freeze({
      /**
       * Stores the one link of an import in place of the one before, and deletes links made at
       * `since` or before. The caller holds `tableImports.lockStarts`, so two of these never
       * wait for each other's rows.
       */
      async replace({
        importId,
        tenantId,
        tokenHash,
        subjectId,
        apiKeyId,
        actor,
        now,
        since,
        expiresAt,
      }) {
        tx.write();
        await tx.query(
          "DELETE FROM table_import_links WHERE import_id IN (SELECT import_id FROM table_import_links WHERE tenant_id=$1 AND created_at<=$2 ORDER BY created_at LIMIT $3)",
          [uuid(tenantId), time(since), SWEEP],
        );
        await tx.query("DELETE FROM table_import_links WHERE import_id=$1", [
          uuid(importId),
        ]);
        await tx.query(
          "INSERT INTO table_import_links(import_id,tenant_id,token_hash,subject_id,api_key_id,actor,created_at,expires_at) VALUES($1,$2,$3,$4,$5,$6::jsonb,$7,$8)",
          [
            importId,
            tenantId,
            sha(tokenHash),
            uuid(subjectId),
            uuid(apiKeyId),
            JSON.stringify(actor),
            time(now),
            time(expiresAt),
          ],
        );
      },
      /**
       * The link with this token while it works: its own time and the import's are not over, and
       * the import, still its maker's, waits for parts. What is needed to check its person
       * again; or null.
       */
      async find({ tokenHash, now }) {
        const row = (
          await tx.query(
            "SELECT l.import_id,l.tenant_id,l.subject_id,l.api_key_id,l.actor,i.folder_id FROM table_import_links l JOIN table_imports i ON i.id=l.import_id AND i.created_by=l.subject_id WHERE l.token_hash=$1 AND l.expires_at>$2 AND i.expires_at>$2 AND i.state='uploading'",
            [sha(tokenHash), time(now)],
          )
        ).rows[0];
        return row
          ? Object.freeze({
              importId: row.import_id,
              tenantId: row.tenant_id,
              subjectId: row.subject_id,
              apiKeyId: row.api_key_id,
              actor: row.actor,
              folderId: row.folder_id,
            })
          : null;
      },
      /** Ends the link of an import, if it has one. */
      async end({ importId }) {
        tx.write();
        await tx.query("DELETE FROM table_import_links WHERE import_id=$1", [
          uuid(importId),
        ]);
      },
    }),
  };
}
