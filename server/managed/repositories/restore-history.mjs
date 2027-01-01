import { StoreError } from "../store-errors.mjs";
import { requireUuid } from "../facts.mjs";
import { assetKind } from "../asset-kinds.mjs";
import { whiteboardIdSets } from "../whiteboard-ids.mjs";
import { placementIndex } from "../whiteboard-placement-index.mjs";
import { documentBoardScopes } from "../document-board-scopes.mjs";
import { exactBytes, hashBytes, insertDocumentRow } from "./common.mjs";

/**
 * DG-572 part C3: the rows of what was proposed, approved and published, written as a backup
 * recorded them: their own ids, dates and people. Internal, like `restores.mjs`: only the
 * operator restore's service calls these, after it has proved the actor is an administrator.
 *
 * Ten of the database's checks compare a row with the present state of its document and
 * cannot hold for an approval of last month. They step aside for the transaction that `open`
 * marks (migration 143: an audit row of `RESTORE_HISTORY_ACTION` this transaction wrote,
 * named in `atlas.restore_run`) until `close`. Every other check stays in force: what a
 * decision may become, what a version pins, what is sealed, who approved.
 */
export const RESTORE_HISTORY_ACTION = "operator.restore.history";
// One read names at most this many ids.
const MAX_IDS = 1000;
const ids = (values) => {
  for (const v of values) requireUuid(v);
  return values;
};
const at = (value) => {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) throw new StoreError("invalid-input");
  return date;
};
const authorityOf = (pin) =>
  pin.sourcePublicationId === null
    ? { type: "direct" }
    : {
        type: "publication",
        publicationId: pin.sourcePublicationId,
        targetDocumentId: pin.sourceTargetDocumentId,
      };

export function restoreHistoryRepositories(tx) {
  /** Rows of one `SELECT … WHERE id = ANY($1)`, however many ids there are. */
  async function rowsOf(sql, values) {
    const out = [];
    const list = ids([...new Set(values)]);
    for (let from = 0; from < list.length; from += MAX_IDS)
      out.push(
        ...(await tx.query(sql, [list.slice(from, from + MAX_IDS)])).rows,
      );
    return out;
  }
  const audited = (audit, resourceId, resourceVersion = null) =>
    tx.audit.append({ ...audit, resourceId, resourceVersion });

  return {
    restoreHistory: {
      /**
       * What the server already holds of the rows a backup's history names: publications and
       * revisions with the document they belong to, proposals, the people of the tenant, and
       * documents, with whether each is in the Trash. A row that is there satisfies whatever
       * needs it and is never written again.
       */
      async present({
        publicationIds,
        revisionIds,
        proposalIds,
        documentIds,
        personIds,
        tenantId,
      }) {
        requireUuid(tenantId);
        const people = (
          await rowsOf(
            "SELECT id,tenant_id FROM subjects WHERE id=ANY($1::uuid[])",
            personIds,
          )
        ).filter((r) => r.tenant_id === tenantId);
        const documents = await rowsOf(
          "SELECT id,deleted_at FROM documents WHERE id=ANY($1::uuid[])",
          documentIds,
        );
        const publications = await rowsOf(
          "SELECT id,document_id,revision_document_id,revision_id,number FROM publications WHERE id=ANY($1::uuid[])",
          publicationIds,
        );
        const revisions = await rowsOf(
          "SELECT id,document_id,content_hash FROM revisions WHERE id=ANY($1::uuid[])",
          revisionIds,
        );
        const proposals = await rowsOf(
          "SELECT id,status,target_document_id FROM proposals WHERE id=ANY($1::uuid[])",
          proposalIds,
        );
        return {
          publications: new Map(
            publications.map((r) => [
              r.id,
              {
                documentId: r.document_id,
                revisionDocumentId: r.revision_document_id,
                revisionId: r.revision_id,
                number: String(r.number),
              },
            ]),
          ),
          revisions: new Map(
            revisions.map((r) => [
              r.id,
              { documentId: r.document_id, contentHash: r.content_hash },
            ]),
          ),
          proposals: new Map(
            proposals.map((r) => [
              r.id,
              { status: r.status, targetDocumentId: r.target_document_id },
            ]),
          ),
          people: new Set(people.map((r) => r.id)),
          documents: new Set(documents.map((r) => r.id)),
          trashed: new Set(
            documents.filter((r) => r.deleted_at !== null).map((r) => r.id),
          ),
        };
      },
      /**
       * DG-572 C3c: of a backup's folder requests and the folders they name, which requests are
       * here already, which folders are live (not in the Trash), and which of those have a
       * submitted or publishing request.
       */
      async folderRequestsHere({ requestIds, folderIds }) {
        const requests = await rowsOf(
          "SELECT id FROM folder_publications WHERE id=ANY($1::uuid[])",
          requestIds,
        );
        const folders = await rowsOf(
          "SELECT id FROM folders WHERE id=ANY($1::uuid[]) AND deleted_at IS NULL",
          folderIds,
        );
        const open = await rowsOf(
          "SELECT DISTINCT source_folder_id FROM folder_publications WHERE source_folder_id=ANY($1::uuid[]) AND status IN ('submitted','publishing')",
          folderIds,
        );
        return {
          requests: new Set(requests.map((r) => r.id)),
          folders: new Set(folders.map((r) => r.id)),
          open: new Set(open.map((r) => r.source_folder_id)),
        };
      },
      /**
       * Marks this transaction as one that restores history: the audit row is the record of it.
       * Returns the row's id.
       */
      async open({ audit, resourceId, details }) {
        const entry = await tx.audit.append({
          ...audit,
          action: RESTORE_HISTORY_ACTION,
          resourceId,
          resourceVersion: null,
          details,
        });
        await tx.query("SELECT set_config('atlas.restore_run',$1,true)", [
          entry.id,
        ]);
        return entry.id;
      },
      /** Marks the same transaction again after `close`, with the record `open` wrote. */
      async resume(id) {
        requireUuid(id);
        await tx.query("SELECT set_config('atlas.restore_run',$1,true)", [id]);
      },
      /** Back under every check: what follows is written as a save is. */
      async close() {
        await tx.query("SELECT set_config('atlas.restore_run','',true)");
      },
      /** A document's row alone; its versions follow in this transaction. */
      async insertDocument({
        id,
        folderId,
        ownerId,
        title,
        kind,
        visibility,
        headRevisionId,
        parentDocumentId,
        catalogSource,
        position = null,
        createdAt = null,
      }) {
        tx.write();
        ids([id, folderId, ownerId, headRevisionId]);
        if (parentDocumentId !== null) requireUuid(parentDocumentId);
        if ((assetKind(kind)?.catalog === true) !== (catalogSource !== null))
          throw new StoreError("invalid-input");
        await insertDocumentRow(tx, {
          id,
          folderId,
          ownerId,
          title,
          kind,
          visibility,
          headRevisionId,
          parentDocumentId,
          position,
          createdAt,
        });
        if (catalogSource)
          await tx.catalogs.attachDescriptor(id, catalogSource);
      },
      async insertOrigin({ documentId, origin }) {
        tx.write();
        ids([
          documentId,
          origin.documentId,
          origin.publicationId,
          origin.revisionId,
        ]);
        await tx.query(
          "INSERT INTO copy_origins(document_id,source_document_id,source_publication_id,source_revision_id) VALUES($1,$2,$3,$4)",
          [
            documentId,
            origin.documentId,
            origin.publicationId,
            origin.revisionId,
          ],
        );
      },
      /**
       * DG-590: the one writer of a form's text that does not ask form-source-check.mjs: a whole
       * history is stored as it was. A form that hides names is kept by it, and can be neither
       * published (`publications.insert`, platform.mjs) nor answered (published-forms.mjs).
       *
       * One version a document had; `insertRevisionParts` adds what it was saved with.
       * `chainRevisionId` is the version a whiteboard's set of every id it ever held goes on
       * from (DG-533).
       */
      async insertRevision({
        record: r,
        bytes,
        parentRevisionId,
        chainRevisionId,
      }) {
        tx.write();
        ids([r.revisionId, r.documentId, r.actorId, r.reviewTargetId]);
        const source = exactBytes(bytes);
        if (hashBytes(source) !== r.contentHash)
          throw new StoreError("backup-integrity-failed");
        let boardIds = null,
          placements = null;
        if (assetKind(r.kind)?.format === "whiteboard") {
          const text = source.toString("utf8");
          const chain = chainRevisionId
            ? (
                await tx.query(
                  "SELECT whiteboard_ids FROM revisions WHERE id=$1",
                  [chainRevisionId],
                )
              ).rows[0]
            : null;
          boardIds = whiteboardIdSets(
            chain?.whiteboard_ids ?? null,
            text,
          ).everSeen;
          placements = JSON.stringify(placementIndex(text));
        }
        // DG-540: a document's board scopes, worked out again from its text.
        const scopes =
          r.kind === "doc" ? documentBoardScopes(source.toString("utf8")) : [];
        await tx.query(
          `INSERT INTO revisions(id,document_id,parent_revision_id,actor_id,source_bytes,content_hash,schema_version,renderer_version,summary,valid,diagnostics,review_target_id,review_base_publication_id,revision_kind,created_at,whiteboard_ids,whiteboard_placements,board_scopes)
           VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb,$12,$13,$14,$15,$16::text[],$17::jsonb,$18::jsonb)`,
          [
            r.revisionId,
            r.documentId,
            parentRevisionId,
            r.actorId,
            source,
            r.contentHash,
            r.schemaVersion,
            r.rendererVersion,
            r.summary,
            r.valid,
            JSON.stringify(r.diagnostics),
            r.reviewTargetId,
            r.reviewBasePublicationId,
            r.savedAs,
            at(r.createdAt),
            boardIds,
            placements,
            scopes.length ? JSON.stringify(scopes) : null,
          ],
        );
      },
      /**
       * What a version was saved with: the exact versions it pins, its catalog parts, pictures
       * and blocks. `blocks` is false for the version that stays the newest: the block rules pin
       * that one's blocks when it is settled.
       */
      async insertRevisionParts({ record: r, manifest, blocks }) {
        tx.write();
        ids([r.revisionId, r.documentId]);
        for (const pin of r.dependencies)
          await tx.dependencies.add(r.revisionId, {
            kind: pin.kind,
            reference: pin.reference,
            documentId: pin.documentId,
            revisionId: pin.revisionId,
            contentHash: pin.contentHash,
            authority: authorityOf(pin),
          });
        for (const base of r.overrideBases)
          await tx.overrideBases.add(r.revisionId, base);
        if (manifest) await tx.catalogs.addManifest(r.revisionId, manifest);
        for (const { assetId } of r.images)
          await tx.assets.linkRevision(r.revisionId, assetId);
        if (blocks)
          await tx.documentBlocks.pin(
            r.revisionId,
            r.documentId,
            r.blocks.map(({ blockId, blockRevisionId }) => ({
              blockId,
              blockRevisionId,
            })),
          );
      },
      /**
       * A block with its versions under their own ids and numbers. `headRevisionId` is the
       * version the document showed, so that the document's newest version pins it; `settleBlock`
       * then says what became of the block. One only older versions name comes back deleted.
       */
      async insertBlock({
        documentId,
        blockId,
        kind,
        title,
        headRevisionId,
        actorId,
        createdAt,
        deleted,
        revisions,
      }) {
        tx.write();
        ids([documentId, blockId, headRevisionId, actorId]);
        await tx.query(
          "INSERT INTO document_blocks(id,document_id,kind,title,head_revision_id,created_by,created_at,deleted_by,deleted_at) VALUES($1,$2,$3,$4,$5,$6,$7,CASE WHEN $8::boolean THEN $6::uuid END,CASE WHEN $8::boolean THEN $7::timestamptz END)",
          [
            blockId,
            documentId,
            kind,
            title,
            headRevisionId,
            actorId,
            at(createdAt),
            deleted,
          ],
        );
        for (const v of revisions)
          await tx.query(
            "INSERT INTO document_block_revisions(id,document_id,block_id,number,definition_yaml,content_hash,actor_id,created_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8)",
            [
              v.revisionId,
              documentId,
              blockId,
              v.number,
              v.definition,
              v.contentHash,
              actorId,
              at(createdAt),
            ],
          );
      },
      /** The block as the backup last saw it: its newest version, or deleted. */
      async settleBlock({
        documentId,
        blockId,
        headRevisionId,
        title,
        deletedBy,
        deletedAt,
      }) {
        tx.write();
        ids([documentId, blockId, headRevisionId]);
        const done = await tx.query(
          "UPDATE document_blocks SET head_revision_id=$3,title=$4,deleted_by=$5,deleted_at=$6,version=version+1 WHERE document_id=$1 AND id=$2 RETURNING id",
          [
            documentId,
            blockId,
            headRevisionId,
            title,
            deletedBy,
            deletedAt === null ? null : at(deletedAt),
          ],
        );
        if (!done.rows[0]) throw new StoreError("precondition-failed");
      },
      /** A proposal as it was sent in; `decideProposal` then gives it its outcome. */
      async insertProposal({ record: p, tenantId, audit }) {
        tx.write();
        ids([
          p.proposalId,
          p.submittedDocumentId,
          p.submittedRevisionId,
          p.authorId,
          tenantId,
        ]);
        await tx.query(
          "INSERT INTO proposals(id,target_document_id,target_folder_id,submitted_document_id,submitted_revision_id,expected_publication_id,author_id,status,comment,resealed_revision_id,redraw_design,created_at) VALUES($1,$2,$3,$4,$5,$6,$7,'submitted',$8,$9,$10,$11)",
          [
            p.proposalId,
            p.targetDocumentId,
            p.targetFolderId,
            p.submittedDocumentId,
            p.submittedRevisionId,
            p.expectedPublicationId,
            p.authorId,
            p.comment,
            p.resealedRevisionId,
            p.redrawDesign,
            at(p.createdAt),
          ],
        );
        await tx.query(
          "INSERT INTO proposal_display_metadata(proposal_id,tenant_id,status,submitted_title,submitted_kind,submission_summary) VALUES($1,$2,'recorded',$3,$4,$5)",
          [p.proposalId, tenantId, p.title, p.kind, p.summary],
        );
        for (const s of p.reviewedStories)
          await tx.query(
            "INSERT INTO template_review_stories(proposal_id,position,document_id,created_at) VALUES($1,$2,$3,$4)",
            [p.proposalId, s.position, s.documentId, at(s.createdAt)],
          );
        for (const m of p.packageMembers)
          await tx.query(
            "INSERT INTO design_package_proposal_members(proposal_id,member_document_id,submitted_document_id,submitted_revision_id,expected_publication_id,created_at) VALUES($1,$2,$3,$4,$5,$6)",
            [
              p.proposalId,
              m.documentId,
              m.submittedDocumentId,
              m.submittedRevisionId,
              m.expectedPublicationId,
              at(m.createdAt),
            ],
          );
        await audited(audit, p.proposalId, "1");
      },
      /** The decision with the person, the time and the words it had. */
      async decideProposal({ record: p, audit }) {
        tx.write();
        const done = await tx.query(
          "UPDATE proposals SET status=$2,decision_actor_id=$3,decision_at=$4,decision_comment=$5,approved_revision_id=$6,created_document_id=$7,created_revision_id=$8,version=2 WHERE id=$1 AND status='submitted' AND version=1 RETURNING id",
          [
            p.proposalId,
            p.status,
            p.decision.actorId,
            at(p.decision.decidedAt),
            p.decision.comment,
            p.approvedRevisionId,
            p.createdDocumentId,
            p.createdRevisionId,
          ],
        );
        if (!done.rows[0]) throw new StoreError("precondition-failed");
        await audited(audit, p.proposalId, "2");
      },
      /**
       * One folder request as a backup recorded it, submitted at version 1 on the day it was made,
       * with its folders and documents; `decideFolderRequest` then gives it what became of it.
       * Never with a reader list: a restore brings back only a request open to everyone.
       */
      async insertFolderRequest({ record: r, tenantId, audit }) {
        tx.write();
        ids([
          r.folderPublicationId,
          tenantId,
          r.requesterId,
          r.sourceFolderId,
          r.destinationFolderId,
          r.publicFolderId,
        ]);
        await tx.query(
          "INSERT INTO folder_publications(id,tenant_id,mode,status,requester_id,source_folder_id,destination_folder_id,public_folder_id,summary,created_at) VALUES($1,$2,$3,'submitted',$4,$5,$6,$7,$8,$9)",
          [
            r.folderPublicationId,
            tenantId,
            r.mode,
            r.requesterId,
            r.sourceFolderId,
            r.destinationFolderId,
            r.publicFolderId,
            r.summary,
            at(r.createdAt),
          ],
        );
        const folders = [[], [], [], [], [], []];
        for (const f of r.folders)
          [
            f.sourceFolderId,
            f.publicFolderId,
            f.publicParentId,
            f.action,
            f.name,
            f.depth,
          ].forEach((v, k) => folders[k].push(v));
        await tx.query(
          "INSERT INTO folder_publication_folders(folder_publication_id,source_folder_id,public_folder_id,public_parent_id,action,name,depth) SELECT $1,s,p,pp,a,n,d FROM unnest($2::uuid[],$3::uuid[],$4::uuid[],$5::text[],$6::text[],$7::int[]) AS t(s,p,pp,a,n,d)",
          [r.folderPublicationId, ...folders],
        );
        const items = [[], [], [], [], [], [], [], [], []];
        for (const i of r.items)
          [
            i.position,
            i.sourceDocumentId,
            i.sourceRevisionId,
            i.sourceFolderId,
            i.publicDocumentId,
            i.action,
            i.kind,
            i.title,
            i.contentHash,
          ].forEach((v, k) => items[k].push(v));
        if (r.items.length)
          await tx.query(
            "INSERT INTO folder_publication_items(folder_publication_id,position,source_document_id,source_revision_id,source_folder_id,public_document_id,action,kind,title,content_hash) SELECT $1,o,sd,sr,sf,pd,a,k,ti,h FROM unnest($2::int[],$3::uuid[],$4::uuid[],$5::uuid[],$6::uuid[],$7::text[],$8::text[],$9::text[],$10::text[]) AS t(o,sd,sr,sf,pd,a,k,ti,h)",
            [r.folderPublicationId, ...items],
          );
        await audited(audit, r.folderPublicationId, "1");
      },
      /**
       * What became of a folder request, a version at a time as it happened: the decision, how
       * far it had published, where it failed and who stopped it. A submitted request stays as
       * `insertFolderRequest` wrote it. Returns its last version.
       */
      async decideFolderRequest({ record: r, audit }) {
        tx.write();
        if (r.status === "submitted") return 1;
        const counted = ["approved", "stopped"].includes(r.status);
        const step = async (version, sql, values) => {
          const done = await tx.query(sql, [r.folderPublicationId, ...values]);
          if (!done.rows[0]) throw new StoreError("precondition-failed");
          await audited(audit, r.folderPublicationId, String(version));
        };
        await step(
          2,
          "UPDATE folder_publications SET status=$2,decision_actor_id=$3,decision_at=$4,decision_comment=$5,folders_done=$6,published_count=$7,batch_count=$8,failure_code=$9,failure_position=$10,failure_at=$11,version=2 WHERE id=$1 AND status='submitted' AND version=1 RETURNING id",
          [
            r.status === "stopped" ? "publishing" : r.status,
            r.decision.actorId,
            at(r.decision.decidedAt),
            r.decision.comment,
            counted ? r.foldersDone : 0,
            counted ? r.publishedCount : 0,
            counted ? r.batchCount : 0,
            r.failure?.code ?? null,
            r.failure?.position ?? null,
            r.failure ? at(r.failure.failedAt) : null,
          ],
        );
        if (r.status !== "stopped") return 2;
        await step(
          3,
          "UPDATE folder_publications SET status='stopped',stopped_actor_id=$2,stopped_at=$3,version=3 WHERE id=$1 AND status='publishing' AND version=2 RETURNING id",
          [r.stopped.actorId, at(r.stopped.stoppedAt)],
        );
        return 3;
      },
      /**
       * One published version under its own number, with what it was published with: the pins of
       * the version it shows and the template, designs and package it was approved against.
       */
      async insertPublication({ record: p, documentId, tenantId, audit }) {
        tx.write();
        // As a publication does (DG-339): who may read the document can widen.
        tx.markAccess();
        ids([
          p.publicationId,
          documentId,
          p.revisionDocumentId,
          p.revisionId,
          p.proposalId,
          p.authorId,
          p.approverId,
          tenantId,
        ]);
        const createdAt = at(p.createdAt);
        await tx.query(
          "INSERT INTO publications(id,document_id,number,revision_document_id,revision_id,proposal_id,author_id,approver_id,renderer_version,created_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)",
          [
            p.publicationId,
            documentId,
            p.number,
            p.revisionDocumentId,
            p.revisionId,
            p.proposalId,
            p.authorId,
            p.approverId,
            p.rendererVersion,
            createdAt,
          ],
        );
        await tx.query(
          "INSERT INTO publication_dependencies(publication_id,reference,kind,document_id,revision_id,content_hash,hash_meaning,source_publication_id,source_target_document_id) SELECT $1,reference,kind,document_id,dependency_revision_id,content_hash,hash_meaning,source_publication_id,source_target_document_id FROM revision_dependencies WHERE revision_id=$2",
          [p.publicationId, p.revisionId],
        );
        const captured = await tx.query(
          "INSERT INTO publication_display_metadata(publication_id,tenant_id,source_reviewed_proposal_id,status,title,kind) SELECT $1,$2,proposal_id,'recorded',submitted_title,submitted_kind FROM proposal_display_metadata WHERE proposal_id=$3 AND tenant_id=$2 AND status='recorded' RETURNING publication_id",
          [p.publicationId, tenantId, p.sourceReviewedProposalId],
        );
        if (captured.rowCount !== 1) throw new StoreError("invalid-input");
        const shown = [
          ["story_publication_templates", "template", p.storyTemplate],
          ["content_theme_publications", "theme", p.theme],
          ["document_publication_designs", "design", p.documentDesign],
        ];
        for (const [table, what, v] of shown)
          if (v)
            await tx.query(
              `INSERT INTO ${table}(publication_id,document_id,${what}_document_id,${what}_publication_id,${what}_name,${what}_version,pinned,created_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,
              [
                p.publicationId,
                documentId,
                v.documentId,
                v.publicationId,
                v.name,
                v.version,
                v.pinned,
                at(v.createdAt),
              ],
            );
        if (p.designPackage) {
          const v = p.designPackage;
          await tx.query(
            "INSERT INTO content_package_publications(publication_id,document_id,package_document_id,package_publication_id,name,version,pinned,created_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8)",
            [
              p.publicationId,
              documentId,
              v.documentId,
              v.publicationId,
              v.name,
              v.version,
              v.pinned,
              at(v.createdAt),
            ],
          );
        }
        for (const m of p.packageMembers)
          await tx.query(
            "INSERT INTO design_package_members(publication_id,package_document_id,member_document_id,member_publication_id,kind,name,version,changed,created_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)",
            [
              p.publicationId,
              documentId,
              m.documentId,
              m.publicationId,
              m.kind,
              m.name,
              m.version,
              m.changed,
              at(m.createdAt),
            ],
          );
        await audited(audit, p.publicationId);
        tx.outbox.enqueue({
          type: "publication.created",
          resourceId: documentId,
          requestId: audit.requestId,
        });
      },
      /** The design package a design belongs to, since when and under which name. */
      async insertPackageMembership({ documentId, tenantId, membership: m }) {
        tx.write();
        ids([documentId, tenantId, m.packageDocumentId]);
        await tx.query(
          "INSERT INTO design_package_memberships(member_document_id,tenant_id,package_document_id,kind,name,joined_at) VALUES($1,$2,$3,$4,$5,$6)",
          [
            documentId,
            tenantId,
            m.packageDocumentId,
            m.kind,
            m.name,
            at(m.joinedAt),
          ],
        );
      },
      /** A design a package's draft is changing, with the private copy that holds the change. */
      async insertPackageDraftMember({ draftId, member: m }) {
        tx.write();
        ids([draftId, m.documentId, m.draftDocumentId]);
        await tx.query(
          "INSERT INTO design_package_draft_members(package_draft_document_id,member_document_id,member_draft_document_id,created_at) VALUES($1,$2,$3,$4)",
          [draftId, m.documentId, m.draftDocumentId, at(m.createdAt)],
        );
      },
      /** DG-572 C6b: of `revisionIds`, those this tenant holds, as a Map to their document. */
      async revisionsHere({ revisionIds, tenantId }) {
        requireUuid(tenantId);
        const list = ids([...new Set(revisionIds)]),
          out = new Map();
        for (let from = 0; from < list.length; from += MAX_IDS)
          for (const r of (
            await tx.query(
              "SELECT r.id,r.document_id FROM revisions r JOIN documents d ON d.id=r.document_id JOIN subjects s ON s.id=d.owner_id AND s.tenant_id=$2 WHERE r.id=ANY($1::uuid[])",
              [list.slice(from, from + MAX_IDS), tenantId],
            )
          ).rows)
            out.set(r.id, r.document_id);
        return out;
      },
      /**
       * DG-572 C6b: version `revisionId` of `documentId`, written in this transaction, was
       * written by the conversion of older charts from `authoredRevisionId` (DG-557).
       */
      async insertRevisionConversion({
        revisionId,
        documentId,
        authoredRevisionId,
      }) {
        tx.write();
        ids([revisionId, documentId]);
        if (authoredRevisionId !== null) requireUuid(authoredRevisionId);
        const { rowCount } = await tx.query(
          "INSERT INTO revision_conversions(revision_id,document_id,authored_revision_id,saved_at) SELECT r.id,r.document_id,$3::uuid,r.created_at FROM revisions r WHERE r.id=$1 AND r.document_id=$2",
          [revisionId, documentId, authoredRevisionId],
        );
        if (rowCount !== 1) throw new StoreError("not-found");
      },
      /**
       * DG-572 C7b: what the catalog of `tenantId` holds of a backup's changes, with `lock` its
       * version row locked to the end of the transaction, as every catalog change locks it: `version`
       * (null when the tenant has no catalog), the `ids` of the changes it holds, and the
       * changes it recorded under each of `versions`.
       */
      async catalogHistoryHere({
        tenantId,
        ids: changeIds,
        versions,
        lock = false,
      }) {
        requireUuid(tenantId);
        for (const v of versions)
          if (!Number.isSafeInteger(v) || v < 1)
            throw new StoreError("invalid-input");
        const found = (
          await tx.query(
            `SELECT version FROM hosted_catalog_versions WHERE tenant_id=$1${lock ? " FOR UPDATE" : ""}`,
            [tenantId],
          )
        ).rows[0];
        const held = new Set();
        const list = ids([...new Set(changeIds)]);
        for (let from = 0; from < list.length; from += MAX_IDS)
          for (const r of (
            await tx.query(
              "SELECT id FROM hosted_catalog_history WHERE tenant_id=$1 AND id=ANY($2::uuid[])",
              [tenantId, list.slice(from, from + MAX_IDS)],
            )
          ).rows)
            held.add(r.id);
        const byVersion = new Map();
        const wanted = [...new Set(versions)];
        for (let from = 0; from < wanted.length; from += MAX_IDS)
          for (const r of (
            await tx.query(
              "SELECT version,action,role,vendor,old_revision,new_revision FROM hosted_catalog_history WHERE tenant_id=$1 AND version=ANY($2::bigint[])",
              [tenantId, wanted.slice(from, from + MAX_IDS).map(String)],
            )
          ).rows) {
            const v = Number(r.version);
            if (!byVersion.has(v)) byVersion.set(v, []);
            byVersion.get(v).push({
              action: r.action,
              role: r.role,
              vendor: r.vendor,
              oldRevision: r.old_revision,
              newRevision: r.new_revision,
            });
          }
        return {
          version: found ? Number(found.version) : null,
          ids: held,
          versions: byVersion,
        };
      },
      /** DG-572 C7b: one catalog change, under its own id, version and time. */
      async insertCatalogChange({ tenantId, change: ch, oldText, newText }) {
        tx.write();
        ids([tenantId, ch.id]);
        if (ch.actorId !== null) requireUuid(ch.actorId);
        await tx.query(
          "INSERT INTO hosted_catalog_history(id,tenant_id,version,action,role,vendor,old_revision,new_revision,old_text,new_text,actor_id,created_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)",
          [
            ch.id,
            tenantId,
            String(ch.version),
            ch.action,
            ch.role,
            ch.vendor,
            ch.oldRevision,
            ch.newRevision,
            oldText,
            newText,
            ch.actorId,
            at(ch.createdAt),
          ],
        );
      },
      /**
       * DG-572 C7b: raises the catalog's version of `tenantId` to at least `to`, so the changes
       * that come back stand below every change made after them. Its sources stay as they are.
       */
      async raiseCatalogVersion({ tenantId, to }) {
        tx.write();
        requireUuid(tenantId);
        if (!Number.isSafeInteger(to) || to < 1)
          throw new StoreError("invalid-input");
        const { rowCount } = await tx.query(
          "UPDATE hosted_catalog_versions SET version=GREATEST(version,$2::bigint),updated_at=clock_timestamp() WHERE tenant_id=$1",
          [tenantId, String(to)],
        );
        if (rowCount !== 1) throw new StoreError("not-found");
      },
      /** DG-572 C6b: where chart `chartId` was written before it was converted, with its date. */
      async insertChartConversion({ chartId, record: c }) {
        tx.write();
        ids([chartId, c.chartRevisionId, c.documentId, c.sourceRevisionId]);
        if (c.blockId !== null) requireUuid(c.blockId);
        await tx.query(
          "INSERT INTO chart_conversions(chart_id,chart_revision_id,document_id,source_revision_id,block_id,source_name,source_title,source_hash,occurrence,changed_from_publication,created_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)",
          [
            chartId,
            c.chartRevisionId,
            c.documentId,
            c.sourceRevisionId,
            c.blockId,
            c.sourceName,
            c.sourceTitle,
            c.sourceHash,
            c.occurrence,
            c.changedFromPublication,
            at(c.createdAt),
          ],
        );
      },
    },
  };
}
