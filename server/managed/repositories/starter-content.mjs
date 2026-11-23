import { randomUUID } from "node:crypto";
import { StoreError } from "../store-errors.mjs";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const GROUPS = new Set(["components", "templates", "examples"]);
const OUTCOMES = new Set(["published", "existing", "baseline"]);
// A starter's release path, as migrations 034, 052 (DG-263, the `projects`
// group) and 061 (DG-259, the `products` group) check it.
const ITEM_KEY =
  /^(components|templates|examples|projects|products)\/[A-Za-z0-9][A-Za-z0-9 ._/-]*\.(yaml|md)$/;
const itemKey = (value) => {
  if (
    typeof value !== "string" ||
    value.length > 512 ||
    !ITEM_KEY.test(value) ||
    /(^|\/)\./.test(value) ||
    value.includes("//")
  )
    throw new StoreError("invalid-input");
  return value;
};
const uuid = (value) => {
  if (typeof value !== "string" || !UUID.test(value))
    throw new StoreError("invalid-input");
  return value;
};
const toRecord = (row) =>
  row
    ? {
        tenantId: row.tenant_id,
        ownerId: row.owner_id,
        state: row.state,
        startedAt: new Date(row.started_at).toISOString(),
        leaseExpiresAt: new Date(row.lease_expires_at).toISOString(),
        completedAt: row.completed_at
          ? new Date(row.completed_at).toISOString()
          : null,
        // A run holds the marker (it claimed it and has not released it).
        active: row.run_token !== null,
        folderIds: { ...row.folder_ids },
      }
    : null;

/**
 * The starter content marker of a tenant (migration 018): one row, claimed by
 * the administrator who runs the starter content. The services decide who may
 * claim; this module reads and writes the row. A claim returns a run token;
 * renewing the lease, recording a folder, completing and releasing all name
 * that token, so a run whose lease passed to another one changes nothing.
 */
export function starterContentRepositories(tx) {
  // One running row whose token is `token`, locked; null when the run lost it.
  async function held(tenantId, token) {
    uuid(tenantId);
    uuid(token);
    tx.write();
    return (
      await tx.query(
        "SELECT * FROM starter_content WHERE tenant_id=$1 AND run_token=$2 AND state='running' FOR UPDATE",
        [tenantId, token],
      )
    ).rows[0];
  }
  return {
    starterContent: {
      /** The tenant's marker, or null. */
      async get({ tenantId }) {
        uuid(tenantId);
        return toRecord(
          (
            await tx.query("SELECT * FROM starter_content WHERE tenant_id=$1", [
              tenantId,
            ])
          ).rows[0],
        );
      },
      /**
       * Claims the marker for `ownerId` with a lease of `leaseMs` and a new run
       * token: inserts a new running row, or takes a running row that no run
       * holds. Its own administrator may resume a released run at once;
       * anyone may claim once the lease has ended, and with `takeover: false`
       * only its own administrator. Returns `{claimed, record, token,
       * previousOwnerId}`; `claimed` is false when the row is complete, held
       * by a live run, or not yet free for this caller. `previousOwnerId`
       * names the administrator a takeover came from. The row lock
       * (FOR UPDATE) serializes concurrent claims.
       */
      async claim({ tenantId, ownerId, now, leaseMs, takeover = false }) {
        uuid(tenantId);
        uuid(ownerId);
        tx.write();
        const until = new Date(now + leaseMs),
          token = randomUUID();
        const inserted = (
          await tx.query(
            "INSERT INTO starter_content(tenant_id,owner_id,state,lease_expires_at,run_token) VALUES($1,$2,'running',$3,$4) ON CONFLICT(tenant_id) DO NOTHING RETURNING *",
            [tenantId, ownerId, until, token],
          )
        ).rows[0];
        if (inserted)
          return {
            claimed: true,
            record: toRecord(inserted),
            token,
            previousOwnerId: null,
          };
        const current = (
          await tx.query(
            "SELECT * FROM starter_content WHERE tenant_id=$1 FOR UPDATE",
            [tenantId],
          )
        ).rows[0];
        if (!current) throw new StoreError("unavailable");
        const expired = new Date(current.lease_expires_at).getTime() <= now,
          own = current.owner_id === ownerId;
        if (
          current.state !== "running" ||
          !(own ? expired || current.run_token === null : expired && takeover)
        )
          return {
            claimed: false,
            record: toRecord(current),
            token: null,
            previousOwnerId: null,
          };
        const renewed = (
          await tx.query(
            "UPDATE starter_content SET owner_id=$2,lease_expires_at=$3,run_token=$4 WHERE tenant_id=$1 AND state='running' RETURNING *",
            [tenantId, ownerId, until, token],
          )
        ).rows[0];
        return {
          claimed: true,
          record: toRecord(renewed),
          token,
          previousOwnerId: own ? null : current.owner_id,
        };
      },
      /** Renews the run's lease; false when the run no longer holds it. */
      async renew({ tenantId, token, now, leaseMs }) {
        if (!(await held(tenantId, token))) return false;
        await tx.query(
          "UPDATE starter_content SET lease_expires_at=$3 WHERE tenant_id=$1 AND run_token=$2",
          [tenantId, token, new Date(now + leaseMs)],
        );
        return true;
      },
      /** Records the folder the run created for `group`; false when it lost the run. */
      async recordFolder({ tenantId, token, group, folderId }) {
        if (!GROUPS.has(group)) throw new StoreError("invalid-input");
        uuid(folderId);
        if (!(await held(tenantId, token))) return false;
        await tx.query(
          "UPDATE starter_content SET folder_ids=folder_ids||jsonb_build_object($3::text,$4::text) WHERE tenant_id=$1 AND run_token=$2",
          [tenantId, token, group, folderId],
        );
        return true;
      },
      /**
       * Ends the run without completing it: its administrator may resume at
       * once, anyone else once the lease has ended.
       */
      async release({ tenantId, token }) {
        if (!(await held(tenantId, token))) return false;
        await tx.query(
          "UPDATE starter_content SET run_token=NULL WHERE tenant_id=$1 AND run_token=$2",
          [tenantId, token],
        );
        return true;
      },
      /**
       * How many documents are published directly in the recorded starter
       * folders `folderIds` (the run's progress). Counts only a folder every
       * signed-in person may read: a Public folder (DG-126) whose chain of
       * inherited folders reaches the Public root and so its reader grant for
       * everyone signed in (DG-298: a section such as Assets, or a folder
       * below one, such as the former Components section, now Public › Assets
       * › Components), or a top-level team folder that carries that grant
       * itself (a pre-DG-126 run). So the count never reveals more than every
       * signed-in person may already read.
       */
      async published({ tenantId, folderIds }) {
        uuid(tenantId);
        const ids = [...new Set(folderIds)].map(uuid);
        if (!ids.length) return 0;
        return (
          await tx.query(
            "SELECT count(*)::int AS n FROM documents d JOIN folders f ON f.id=d.folder_id WHERE f.id=ANY($2::uuid[]) AND f.personal_owner_id IS NULL AND d.deleted_at IS NULL AND d.visibility='shared' AND d.publication_id IS NOT NULL AND EXISTS(WITH RECURSIVE up(id,parent_id,access_mode,slot,depth) AS (SELECT f.id,f.parent_id,f.access_mode,f.slot,0 UNION ALL SELECT p.id,p.parent_id,p.access_mode,p.slot,u.depth+1 FROM up u JOIN folders p ON p.id=u.parent_id WHERE u.access_mode='inherited' AND u.depth<64) SELECT 1 FROM up t JOIN folder_grants g ON g.folder_id=t.id WHERE t.parent_id IS NULL AND (t.depth=0 OR t.slot='public-root') AND g.tenant_id=$1 AND g.principal_type='everyone-signed-in' AND g.object_id=$1 AND g.role='reader')",
            [tenantId, ids],
          )
        ).rows[0].n;
      },
      /** Marks the run's row complete; false when the run no longer holds it. */
      async complete({ tenantId, token, now }) {
        if (!(await held(tenantId, token))) return false;
        const at = new Date(now);
        await tx.query(
          "UPDATE starter_content SET state='complete',completed_at=$3,lease_expires_at=$3,run_token=NULL WHERE tenant_id=$1 AND run_token=$2",
          [tenantId, token, at],
        );
        return true;
      },
    },
    starterDeliveries: {
      /** The keys of every starter item delivered to the tenant. */
      async delivered({ tenantId }) {
        uuid(tenantId);
        return (
          await tx.query(
            "SELECT item_key FROM starter_deliveries WHERE tenant_id=$1 AND state='delivered' ORDER BY item_key",
            [tenantId],
          )
        ).rows.map((row) => row.item_key);
      },
      /**
       * Records `key` delivered (`outcome` published or existing) by the
       * starter seed, with the document it published or found; a key already
       * delivered keeps its row. Returns whether this call recorded it.
       */
      async record({ tenantId, key, outcome, documentId, now }) {
        uuid(tenantId);
        itemKey(key);
        if (!OUTCOMES.has(outcome)) throw new StoreError("invalid-input");
        if (documentId !== null) uuid(documentId);
        tx.write();
        const at = new Date(now);
        return (
          (
            await tx.query(
              "INSERT INTO starter_deliveries(tenant_id,item_key,state,outcome,document_id,delivered_at) VALUES($1,$2,'delivered',$3,$4,$5) ON CONFLICT(tenant_id,item_key) DO UPDATE SET state='delivered',outcome=EXCLUDED.outcome,document_id=EXCLUDED.document_id,delivered_at=EXCLUDED.delivered_at,run_token=NULL WHERE starter_deliveries.state='delivering' RETURNING item_key",
              [tenantId, key, outcome, documentId, at],
            )
          ).rows.length === 1
        );
      },
      /**
       * Claims the delivery of `key` for `leaseMs` with a new token: inserts
       * a delivering row, or takes one whose lease has ended. Returns `{token,
       * documentId}` (the document an interrupted attempt created, or null),
       * or null when the key is delivered or another delivery holds it. The
       * upsert's row lock serializes concurrent claims.
       */
      async claim({ tenantId, key, now, leaseMs }) {
        uuid(tenantId);
        itemKey(key);
        tx.write();
        const token = randomUUID(),
          at = new Date(now);
        const row = (
          await tx.query(
            "INSERT INTO starter_deliveries(tenant_id,item_key,state,run_token,lease_expires_at) VALUES($1,$2,'delivering',$3,$4) ON CONFLICT(tenant_id,item_key) DO UPDATE SET run_token=EXCLUDED.run_token,lease_expires_at=EXCLUDED.lease_expires_at WHERE starter_deliveries.state='delivering' AND starter_deliveries.lease_expires_at<=$5 RETURNING document_id",
            [tenantId, key, token, new Date(now + leaseMs), at],
          )
        ).rows[0];
        return row ? { token, documentId: row.document_id ?? null } : null;
      },
      /** Names the document the claim holding `token` created; false when it lost the claim. */
      async attach({ tenantId, key, token, documentId }) {
        uuid(tenantId);
        itemKey(key);
        uuid(token);
        uuid(documentId);
        tx.write();
        return (
          (
            await tx.query(
              "UPDATE starter_deliveries SET document_id=$4 WHERE tenant_id=$1 AND item_key=$2 AND run_token=$3 AND state='delivering' RETURNING item_key",
              [tenantId, key, token, documentId],
            )
          ).rows.length === 1
        );
      },
      /** Marks the claim holding `token` delivered; false when it lost the claim. */
      async finish({ tenantId, key, token, outcome, documentId, now }) {
        uuid(tenantId);
        itemKey(key);
        uuid(token);
        if (!OUTCOMES.has(outcome)) throw new StoreError("invalid-input");
        if (documentId !== null) uuid(documentId);
        tx.write();
        return (
          (
            await tx.query(
              "UPDATE starter_deliveries SET state='delivered',outcome=$4,document_id=$5,delivered_at=$6,run_token=NULL WHERE tenant_id=$1 AND item_key=$2 AND run_token=$3 AND state='delivering' RETURNING item_key",
              [tenantId, key, token, outcome, documentId, new Date(now)],
            )
          ).rows.length === 1
        );
      },
      /** Ends the claim holding `token` undelivered: the next delivery may claim it at once. */
      async release({ tenantId, key, token, now }) {
        uuid(tenantId);
        itemKey(key);
        uuid(token);
        tx.write();
        await tx.query(
          "UPDATE starter_deliveries SET run_token=NULL,lease_expires_at=$4 WHERE tenant_id=$1 AND item_key=$2 AND run_token=$3 AND state='delivering'",
          [tenantId, key, token, new Date(now)],
        );
      },
      /**
       * The documents directly in `folderId`, live or deleted, that may be the
       * starter titled `title` with shipped text `source`, oldest first: those
       * titled `title`, those whose first revision is exactly `source`, and
       * (DG-317, a create stores every Markdown heading with an id) every
       * Markdown document whose first revision is longer than `source`. Each
       * row is `{ id, title, kind, firstText }`; the delivery decides which one
       * is the starter (`findStarterInFolder`). Server-internal.
       */
      async findInFolder({ folderId, title, source }) {
        uuid(folderId);
        if (typeof title !== "string" || typeof source !== "string")
          throw new StoreError("invalid-input");
        const bytes = Buffer.from(source, "utf8");
        return (
          await tx.query(
            "SELECT d.id, d.title, d.kind, r.source_bytes FROM documents d LEFT JOIN revisions r ON r.document_id=d.id AND r.parent_revision_id IS NULL WHERE d.folder_id=$1 AND (d.title=$2 OR r.source_bytes=$3 OR (d.kind='doc' AND octet_length(r.source_bytes)>$4)) ORDER BY d.created_at, d.id",
            [folderId, title, bytes, bytes.length],
          )
        ).rows.map((row) => ({
          id: row.id,
          title: row.title,
          kind: row.kind,
          firstText: row.source_bytes
            ? row.source_bytes.toString("utf8")
            : null,
        }));
      },
      /**
       * DG-228 D3: the document the starter published for `key` (a delivery
       * with outcome `published`), or null.
       */
      async publishedDocument({ tenantId, key }) {
        uuid(tenantId);
        itemKey(key);
        return (
          (
            await tx.query(
              "SELECT document_id FROM starter_deliveries WHERE tenant_id=$1 AND item_key=$2 AND state='delivered' AND outcome='published'",
              [tenantId, key],
            )
          ).rows[0]?.document_id ?? null
        );
      },
      /**
       * The id of the starter's own proposal still open on unpublished document `documentId`,
       * proposing exactly `revisionId`, or null. The summary is a filter, not proof of origin:
       * people write summaries, so a person's proposal with these same words is taken for the
       * starter's. Any other proposal of the revision is not.
       */
      async openStarterProposal({ documentId, revisionId, summary }) {
        uuid(documentId);
        uuid(revisionId);
        const { rows } = await tx.query(
          "SELECT p.id FROM proposals p JOIN proposal_display_metadata m ON m.proposal_id=p.id WHERE p.target_document_id=$1 AND p.submitted_document_id=$1 AND p.submitted_revision_id=$2 AND p.expected_publication_id IS NULL AND p.status='submitted' AND m.submission_summary=$3 ORDER BY p.created_at,p.id LIMIT 1",
          [documentId, revisionId, summary],
        );
        return rows[0]?.id ?? null;
      },
      /**
       * DG-228 D3: what tells whether the starter wrote a brand template's
       * revision `revisionId` (the republish's guard): the delivery of `key`
       * (`{outcome, documentId}` once delivered, else null); the revision and
       * its ancestors, newest first, at most 64 (`{id, documentId,
       * parentRevisionId, summary}`); and the newest submitted proposal of
       * that revision into its own document (`openProposalId`, or null); and
       * whether any such proposal was decided against it (`decided`: rejected,
       * changes requested or withdrawn). Server-internal: the republish only decides from it.
       */
      async templateLineage({ tenantId, key, revisionId }) {
        uuid(tenantId);
        itemKey(key);
        uuid(revisionId);
        const delivery = (
          await tx.query(
            "SELECT outcome,document_id FROM starter_deliveries WHERE tenant_id=$1 AND item_key=$2 AND state='delivered'",
            [tenantId, key],
          )
        ).rows[0];
        const chain = (
          await tx.query(
            "WITH RECURSIVE chain(id,document_id,parent_revision_id,summary,depth) AS (SELECT id,document_id,parent_revision_id,summary,1 FROM revisions WHERE id=$1 UNION ALL SELECT r.id,r.document_id,r.parent_revision_id,r.summary,c.depth+1 FROM revisions r JOIN chain c ON r.id=c.parent_revision_id AND r.document_id=c.document_id WHERE c.depth<64) SELECT id,document_id,parent_revision_id,summary FROM chain ORDER BY depth",
            [revisionId],
          )
        ).rows;
        const proposal = (
          await tx.query(
            "SELECT id FROM proposals WHERE submitted_revision_id=$1 AND target_document_id=submitted_document_id AND status='submitted' ORDER BY created_at DESC,id LIMIT 1",
            [revisionId],
          )
        ).rows[0];
        return {
          delivery: delivery
            ? { outcome: delivery.outcome, documentId: delivery.document_id }
            : null,
          chain: chain.map((r) => ({
            id: r.id,
            documentId: r.document_id,
            parentRevisionId: r.parent_revision_id,
            summary: r.summary,
          })),
          openProposalId: proposal?.id ?? null,
          decided: (
            await tx.query(
              "SELECT EXISTS(SELECT 1 FROM proposals WHERE submitted_revision_id=$1 AND target_document_id=submitted_document_id AND status IN ('changes-requested','rejected','withdrawn')) AS decided",
              [revisionId],
            )
          ).rows[0].decided,
        };
      },
    },
  };
}
