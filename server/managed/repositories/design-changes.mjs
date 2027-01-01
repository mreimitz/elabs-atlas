import { createHash, randomUUID } from "node:crypto";
import { StoreError } from "../store-errors.mjs";
import {
  DESIGN_RECORD_KINDS,
  starterDesignAwaitingMove,
} from "./design-records.mjs";

/**
 * Design changes (migrations 035 and 050, DG-178): the append-only logs of a tenant's design
 * piece pictures, page design layouts and added or retired pieces, and the permanent marker of
 * the release's pieces a tenant was seeded with. A key's rows read as a stack: a change pushes, an undo
 * (a row naming the row it took back in `undoes`) pops. The services decide who may write and
 * what is valid; this module reads and appends rows. Writers of one key serialize on a
 * transaction advisory lock, so two undos never take back the same change.
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SLUG = /^[a-z0-9][a-z0-9-]{0,63}$/;
const DESIGN = /^[a-z][a-z0-9-]{0,63}$/;
const SHA256 = /^[a-f0-9]{64}$/;
const MEDIA_TYPES = new Set(["image/svg+xml", "image/png"]);
const MAX_ART_BYTES = 512 * 1024;
const MAX_LAYOUT_BYTES = 65536;
const MAX_ENTRY_BYTES = 8192;
/** Advisory lock class of one design key (pg_advisory_xact_lock with the key's hash). */
const DESIGN_LOCK_CLASS = 742913035;

const bad = () => {
  throw new StoreError("invalid-input");
};
const uuid = (value) =>
  typeof value === "string" && UUID.test(value) ? value : bad();
const slug = (value) =>
  typeof value === "string" && SLUG.test(value) ? value : bad();
const design = (value) =>
  typeof value === "string" && DESIGN.test(value) ? value : bad();
const optionalUuid = (value) => (value == null ? null : uuid(value));

/**
 * The stack a key's rows (oldest first) leave: each change pushed, each undo popping the row it
 * names. The current state is the top (none: the release's own).
 */
export function changeStack(rows) {
  const stack = [];
  for (const entry of rows) {
    if (entry.undoes) {
      const index = stack.findLastIndex((item) => item.id === entry.undoes);
      if (index >= 0) stack.splice(index, 1);
    } else stack.push(entry);
  }
  return stack;
}

const time = (value) =>
  value instanceof Date ? value.toISOString() : String(value);

export function designChangeRepositories(tx) {
  async function lock(tenantId, key) {
    await tx.query(
      `SELECT pg_advisory_xact_lock(${DESIGN_LOCK_CLASS}, hashtext($1))`,
      [`${tenantId}:${key}`],
    );
  }
  const artRow = (found) => ({
    id: found.id,
    slug: found.slug,
    revision: found.revision,
    mediaType: found.media_type,
    undoes: found.undoes,
    actorId: found.actor_id,
    createdAt: time(found.created_at),
  });
  const pieceRow = (found) => ({
    id: found.id,
    slug: found.slug,
    entry: found.entry,
    revision: found.revision,
    mediaType: found.media_type,
    undoes: found.undoes,
    actorId: found.actor_id,
    createdAt: time(found.created_at),
  });
  const layoutRow = (found) => ({
    id: found.id,
    designId: found.design_id,
    placements: found.placements,
    undoes: found.undoes,
    actorId: found.actor_id,
    createdAt: time(found.created_at),
  });

  return {
    designChanges: {
      /**
       * Locks one key (`art:<slug>`, `layout:<design>` or `piece:<slug>`) for the rest of the
       * transaction.
       */
      async lock({ tenantId, key }) {
        tx.write();
        uuid(tenantId);
        if (
          typeof key !== "string" ||
          !/^(art|layout|piece):[a-z0-9-]+$/.test(key)
        )
          bad();
        await lock(tenantId, key);
      },
      /** Every picture row of the tenant, oldest first, without the bytes. */
      async artRows({ tenantId, slug: only }) {
        uuid(tenantId);
        const params = [tenantId];
        if (only !== undefined) params.push(slug(only));
        const { rows } = await tx.query(
          `SELECT id,slug,revision,media_type,undoes,actor_id,created_at FROM hosted_design_art WHERE tenant_id=$1${only === undefined ? "" : " AND slug=$2"} ORDER BY created_at, id`,
          params,
        );
        return rows.map(artRow);
      },
      /**
       * One stored picture by its revision, or null: a replacing picture, or the picture an
       * added piece was added with.
       */
      async artBytes({ tenantId, slug: name, revision }) {
        uuid(tenantId);
        slug(name);
        if (typeof revision !== "string" || !SHA256.test(revision)) bad();
        const found = (
          await tx.query(
            "SELECT media_type,image_bytes,revision FROM (SELECT media_type,image_bytes,revision,created_at FROM hosted_design_art WHERE tenant_id=$1 AND slug=$2 AND revision=$3 UNION ALL SELECT media_type,image_bytes,revision,created_at FROM hosted_design_pieces WHERE tenant_id=$1 AND slug=$2 AND revision=$3) found ORDER BY created_at DESC LIMIT 1",
            [tenantId, name, revision],
          )
        ).rows[0];
        return found
          ? {
              mediaType: found.media_type,
              bytes: Buffer.from(found.image_bytes),
              revision: found.revision,
            }
          : null;
      },
      /**
       * Appends a picture row: `bytes` with `mediaType` (a new picture), or neither (the
       * release's picture again); `undoes` names the row an undo takes back.
       */
      async appendArt({
        tenantId,
        slug: name,
        mediaType = null,
        bytes = null,
        undoes = null,
        actorId,
      }) {
        tx.write();
        uuid(tenantId);
        slug(name);
        uuid(actorId);
        optionalUuid(undoes);
        let revision = null;
        if (bytes !== null) {
          if (
            !(bytes instanceof Uint8Array) ||
            bytes.length < 1 ||
            bytes.length > MAX_ART_BYTES ||
            !MEDIA_TYPES.has(mediaType)
          )
            bad();
          revision = createHash("sha256").update(bytes).digest("hex");
        } else if (mediaType !== null) bad();
        const id = randomUUID();
        await tx.query(
          "INSERT INTO hosted_design_art(id,tenant_id,slug,media_type,image_bytes,revision,undoes,actor_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8)",
          [
            id,
            tenantId,
            name,
            mediaType,
            bytes === null ? null : Buffer.from(bytes),
            revision,
            undoes,
            actorId,
          ],
        );
        return { id, revision };
      },
      /** One stored picture row's bytes by id (an undo copies it), or null. */
      async artById({ tenantId, id }) {
        uuid(tenantId);
        uuid(id);
        const found = (
          await tx.query(
            "SELECT media_type,image_bytes FROM hosted_design_art WHERE tenant_id=$1 AND id=$2",
            [tenantId, id],
          )
        ).rows[0];
        return found
          ? {
              mediaType: found.media_type,
              bytes:
                found.image_bytes === null
                  ? null
                  : Buffer.from(found.image_bytes),
            }
          : null;
      },
      /** The release's piece slugs the tenant was seeded with. */
      async seeds({ tenantId }) {
        uuid(tenantId);
        const { rows } = await tx.query(
          "SELECT slug FROM hosted_design_seeds WHERE tenant_id=$1 ORDER BY slug",
          [tenantId],
        );
        return rows.map((found) => found.slug);
      },
      /** Marks `slugs` seeded; a slug seeded before keeps its first marker. */
      async seed({ tenantId, slugs }) {
        tx.write();
        uuid(tenantId);
        if (!Array.isArray(slugs)) bad();
        for (const name of slugs) slug(name);
        if (slugs.length === 0) return;
        await tx.query(
          "INSERT INTO hosted_design_seeds(tenant_id,slug) SELECT $1, unnest($2::text[]) ON CONFLICT (tenant_id,slug) DO NOTHING",
          [tenantId, slugs],
        );
      },
      /**
       * DG-337: `pieceRows` and `artRows` of the whole tenant in one statement (it was two):
       * `{ pieces, art }`, each as its own read returns it.
       */
      async piecesAndArtRows({ tenantId }) {
        uuid(tenantId);
        const { rows } = await tx.query(
          `SELECT 'p' AS batch_kind,id,slug,entry,revision,media_type,undoes,actor_id,created_at FROM hosted_design_pieces WHERE tenant_id=$1
           UNION ALL SELECT 'a',id,slug,NULL,revision,media_type,undoes,actor_id,created_at FROM hosted_design_art WHERE tenant_id=$1
           ORDER BY batch_kind DESC,created_at,id`,
          [tenantId],
        );
        return {
          pieces: rows.filter((r) => r.batch_kind === "p").map(pieceRow),
          art: rows.filter((r) => r.batch_kind === "a").map(artRow),
        };
      },
      /** Every added or retired piece row of the tenant, oldest first, without the bytes. */
      async pieceRows({ tenantId, slug: only }) {
        uuid(tenantId);
        const params = [tenantId];
        if (only !== undefined) params.push(slug(only));
        const { rows } = await tx.query(
          `SELECT id,slug,entry,revision,media_type,undoes,actor_id,created_at FROM hosted_design_pieces WHERE tenant_id=$1${only === undefined ? "" : " AND slug=$2"} ORDER BY created_at, id`,
          params,
        );
        return rows.map(pieceRow);
      },
      /**
       * Appends a piece row: `entry` (an object) with the picture's `bytes` and `mediaType` adds
       * the piece; none of them retires it. `undoes` names the row an undo takes back.
       */
      async appendPiece({
        tenantId,
        slug: name,
        entry = null,
        mediaType = null,
        bytes = null,
        undoes = null,
        actorId,
      }) {
        tx.write();
        uuid(tenantId);
        slug(name);
        uuid(actorId);
        optionalUuid(undoes);
        let revision = null;
        let text = null;
        if (entry !== null) {
          if (typeof entry !== "object" || Array.isArray(entry)) bad();
          text = JSON.stringify(entry);
          if (Buffer.byteLength(text) > MAX_ENTRY_BYTES) bad();
          if (
            !(bytes instanceof Uint8Array) ||
            bytes.length < 1 ||
            bytes.length > MAX_ART_BYTES ||
            !MEDIA_TYPES.has(mediaType)
          )
            bad();
          revision = createHash("sha256").update(bytes).digest("hex");
        } else if (bytes !== null || mediaType !== null) bad();
        const id = randomUUID();
        await tx.query(
          "INSERT INTO hosted_design_pieces(id,tenant_id,slug,entry,media_type,image_bytes,revision,undoes,actor_id) VALUES($1,$2,$3,$4::jsonb,$5,$6,$7,$8,$9)",
          [
            id,
            tenantId,
            name,
            text,
            mediaType,
            bytes === null ? null : Buffer.from(bytes),
            revision,
            undoes,
            actorId,
          ],
        );
        return { id, revision };
      },
      /** One piece row's entry and picture by id (an undo copies it), or null. */
      async pieceById({ tenantId, id }) {
        uuid(tenantId);
        uuid(id);
        const found = (
          await tx.query(
            "SELECT entry,media_type,image_bytes FROM hosted_design_pieces WHERE tenant_id=$1 AND id=$2",
            [tenantId, id],
          )
        ).rows[0];
        return found
          ? {
              entry: found.entry,
              mediaType: found.media_type,
              bytes:
                found.image_bytes === null
                  ? null
                  : Buffer.from(found.image_bytes),
            }
          : null;
      },
      /** Every layout row of the tenant, oldest first. */
      async layoutRows({ tenantId, designId }) {
        uuid(tenantId);
        const params = [tenantId];
        if (designId !== undefined) params.push(design(designId));
        const { rows } = await tx.query(
          `SELECT id,design_id,placements,undoes,actor_id,created_at FROM hosted_design_layouts WHERE tenant_id=$1${designId === undefined ? "" : " AND design_id=$2"} ORDER BY created_at, id`,
          params,
        );
        return rows.map(layoutRow);
      },
      /** Appends a layout row: `placements` (an array) or null (the release's layout again). */
      async appendLayout({
        tenantId,
        designId,
        placements,
        undoes = null,
        actorId,
      }) {
        tx.write();
        uuid(tenantId);
        design(designId);
        uuid(actorId);
        optionalUuid(undoes);
        if (placements !== null && !Array.isArray(placements)) bad();
        const text = placements === null ? null : JSON.stringify(placements);
        if (text !== null && Buffer.byteLength(text) > MAX_LAYOUT_BYTES) bad();
        const id = randomUUID();
        await tx.query(
          "INSERT INTO hosted_design_layouts(id,tenant_id,design_id,placements,undoes,actor_id) VALUES($1,$2,$3,$4::jsonb,$5,$6)",
          [id, tenantId, designId, text, undoes, actorId],
        );
        return { id };
      },
      /**
       * DG-338: the tenant's design generation, one statement over existing columns. It changes
       * whenever anything `GET /api/catalog/design` answers from can change, and never returns
       * to an earlier value:
       * - the fold marker (one immutable row per tenant, migration 082);
       * - every theme, story-template and document-design document's id, kind and version
       *   (live or deleted, of any tenant, as `designPublications` reads them). Every update of
       *   a document advances its version, so a new head, a moved current publication, a trash
       *   or a restore all change it;
       * - the count and newest time of their publications (append-only and immutable, with
       *   their sealed design records written in the same transaction, migrations 001/002/081);
       * - the count of the tenant's design_defaults rows (append-only and immutable, 081);
       * - id and version of every folder above a design one of those rows names (DG-682): a
       *   default counts only inside the Design area, and moving a folder changes that without
       *   touching the document. A move advances the folder's version, so moving it back is a
       *   new value too;
       * - the ids of the designs those rows name that count outside the area, as the release
       *   story design awaiting its move does (`starterDesignAwaitingMove`): its marker is an
       *   audit row, which alone touches neither document nor folder. A marker is never
       *   removed, so an id that left this list stays out;
       * - the count of the tenant's design_layout_folds rows (DG-328 F, append-only and
       *   immutable, 095): a recorded layout fold stops the frozen layout being listed.
       * The frozen DG-178 tables (migrations 035, 050, 082) refuse every write, so they are
       * constant and not read. A SHA-256 hex text; only ever compared for equality in memory.
       */
      async generation({ tenantId }) {
        uuid(tenantId);
        const { rows } = await tx.query(
          `WITH RECURSIVE up AS (SELECT fo.id,fo.parent_id,fo.version FROM folders fo WHERE fo.id IN (SELECT d.folder_id FROM design_defaults f JOIN documents d ON d.id=f.document_id WHERE f.tenant_id=$1) UNION SELECT p.id,p.parent_id,p.version FROM folders p JOIN up ON p.id=up.parent_id) SELECT encode(sha256(convert_to(concat_ws('|',coalesce((SELECT 'f:'||coalesce(theme_publication_id::text,'none') FROM design_artwork_folds WHERE tenant_id=$1),'f:unfolded'),(SELECT 'd:'||coalesce(string_agg(id::text||':'||kind||':'||version::text,',' ORDER BY id),'') FROM documents WHERE kind = ANY($2::text[])),(SELECT 'p:'||count(*)::text||':'||coalesce(max(p.created_at)::text,'') FROM publications p JOIN documents d ON d.id=p.document_id WHERE d.kind = ANY($2::text[])),(SELECT 'x:'||count(*)::text FROM design_defaults WHERE tenant_id=$1),(SELECT 'a:'||coalesce(string_agg(id::text||':'||version::text,',' ORDER BY id),'') FROM up),(SELECT 's:'||coalesce(string_agg(DISTINCT d.id::text,',' ORDER BY d.id::text),'') FROM design_defaults f JOIN documents d ON d.id=f.document_id WHERE f.tenant_id=$1 AND ${starterDesignAwaitingMove("$1")}),(SELECT 'l:'||count(*)::text FROM design_layout_folds WHERE tenant_id=$1)),'UTF8')),'hex') AS generation`,
          [tenantId, DESIGN_RECORD_KINDS],
        );
        return rows[0].generation;
      },
      /**
       * DG-323: the tenant's fold marker (migration 082), `{ themeDocumentId,
       * themePublicationId, createdAt }`, or null while its frozen changes are not folded.
       */
      async fold({ tenantId }) {
        uuid(tenantId);
        const { rows } = await tx.query(
          "SELECT theme_document_id,theme_publication_id,created_at FROM design_artwork_folds WHERE tenant_id=$1",
          [tenantId],
        );
        const found = rows[0];
        return found
          ? {
              themeDocumentId: found.theme_document_id,
              themePublicationId: found.theme_publication_id,
              createdAt: time(found.created_at),
            }
          : null;
      },
      /**
       * DG-323: the id of the fold's own proposal still open on theme document `documentId`,
       * proposing exactly `revisionId` from publication `publicationId`, or null. The summary
       * is a filter, not proof of origin: people write summaries, so a person's proposal with
       * these same words is taken for the fold's. Any other proposal of the revision is not.
       */
      async openFoldProposal({
        documentId,
        revisionId,
        publicationId,
        summary,
      }) {
        uuid(documentId);
        uuid(revisionId);
        uuid(publicationId);
        const { rows } = await tx.query(
          "SELECT p.id FROM proposals p JOIN proposal_display_metadata m ON m.proposal_id=p.id WHERE p.target_document_id=$1 AND p.submitted_document_id=$1 AND p.submitted_revision_id=$2 AND p.expected_publication_id=$3 AND p.status='submitted' AND m.submission_summary=$4 ORDER BY p.created_at,p.id LIMIT 1",
          [documentId, revisionId, publicationId, summary],
        );
        return rows[0]?.id ?? null;
      },
      /**
       * DG-323: whether a person decided against the fold on theme document `documentId`
       * (rejected, changes requested or withdrawn, the statuses of the republish's `decided`,
       * DG-228 D5): a proposal of its unpublished head `revisionId` (null when the head is the
       * publication), whatever its words, or a proposal with the fold's `summary` of any revision,
       * so that no later draft or publication proposes the fold again over that decision. The
       * summary is a filter, not proof of origin: a person's decided proposal with these words
       * also makes the fold wait, which leaves the theme as it is. The starter seed applies the
       * same rule to an unpublished starter, with its own `summary` (`approveStarter`).
       */
      async foldProposalDecided({ documentId, revisionId, summary }) {
        uuid(documentId);
        if (revisionId !== null) uuid(revisionId);
        const { rows } = await tx.query(
          "SELECT EXISTS(SELECT 1 FROM proposals p LEFT JOIN proposal_display_metadata m ON m.proposal_id=p.id WHERE p.target_document_id=$1 AND p.submitted_document_id=$1 AND p.status IN ('changes-requested','rejected','withdrawn') AND (p.submitted_revision_id=$2::uuid OR m.submission_summary=$3)) AS decided",
          [documentId, revisionId, summary],
        );
        return rows[0].decided;
      },
      /**
       * DG-323: records the tenant's fold once (the theme document it folded into, the
       * publication it approved or null); false when another run recorded it first.
       */
      async recordFold({
        tenantId,
        themeDocumentId,
        themePublicationId = null,
        actorId,
        requestId,
      }) {
        tx.write();
        uuid(tenantId);
        uuid(themeDocumentId);
        optionalUuid(themePublicationId);
        uuid(actorId);
        if (
          typeof requestId !== "string" ||
          requestId.length < 1 ||
          requestId.length > 200
        )
          bad();
        const { rows } = await tx.query(
          "INSERT INTO design_artwork_folds(tenant_id,theme_document_id,theme_publication_id,actor_id,request_id) VALUES($1,$2,$3,$4,$5) ON CONFLICT (tenant_id) DO NOTHING RETURNING tenant_id",
          [tenantId, themeDocumentId, themePublicationId, actorId, requestId],
        );
        return rows.length === 1;
      },
      /**
       * DG-328 F: the tenant's layout fold markers (migration 095), a Map from document design
       * id to `{ outcome, documentId, publicationId, createdAt }`.
       */
      async layoutFolds({ tenantId }) {
        uuid(tenantId);
        const { rows } = await tx.query(
          "SELECT design_id,outcome,document_id,publication_id,created_at FROM design_layout_folds WHERE tenant_id=$1 ORDER BY design_id",
          [tenantId],
        );
        return new Map(
          rows.map((found) => [
            found.design_id,
            {
              outcome: found.outcome,
              documentId: found.document_id,
              publicationId: found.publication_id,
              createdAt: time(found.created_at),
            },
          ]),
        );
      },
      /**
       * DG-328 F: whether any of the document designs `designIds` has a frozen layout row of the
       * tenant and no layout fold marker yet (one statement; the starter check asks it).
       */
      async layoutFoldPending({ tenantId, designIds }) {
        uuid(tenantId);
        if (!Array.isArray(designIds)) bad();
        for (const id of designIds) design(id);
        if (!designIds.length) return false;
        const { rows } = await tx.query(
          "SELECT EXISTS(SELECT 1 FROM hosted_design_layouts l WHERE l.tenant_id=$1 AND l.design_id = ANY($2::text[]) AND NOT EXISTS(SELECT 1 FROM design_layout_folds f WHERE f.tenant_id=$1 AND f.design_id=l.design_id)) AS pending",
          [tenantId, designIds],
        );
        return rows[0].pending;
      },
      /**
       * DG-328 F: the live document designs directly in the Design area's Document designs
       * section (slot `design-documents`, where the paged view's loader reads them) that have a
       * publication, oldest first: `[{ documentId, publicationId, revisionId, text, firstText }]`,
       * `text` the current publication's exact text and `firstText` the document's first
       * publication's. More than `limit` is `capacity-exceeded`, never a silent cut.
       */
      async layoutFoldTargets({ limit = 200 } = {}) {
        if (!Number.isSafeInteger(limit) || limit < 1 || limit > 2000) bad();
        const { rows } = await tx.query(
          "SELECT d.id,d.publication_id,p.revision_id,convert_from(r.source_bytes,'UTF8') AS text,(SELECT convert_from(r1.source_bytes,'UTF8') FROM publications p1 JOIN revisions r1 ON r1.id=p1.revision_id WHERE p1.document_id=d.id ORDER BY p1.number,p1.created_at,p1.id LIMIT 1) AS first_text FROM documents d JOIN folders f ON f.id=d.folder_id AND f.slot='design-documents' JOIN publications p ON p.id=d.publication_id JOIN revisions r ON r.id=p.revision_id WHERE d.kind='document-design' AND d.deleted_at IS NULL ORDER BY d.created_at,d.id LIMIT $1",
          [limit + 1],
        );
        if (rows.length > limit) throw new StoreError("capacity-exceeded");
        return rows.map((found) => ({
          documentId: found.id,
          publicationId: found.publication_id,
          revisionId: found.revision_id,
          text: found.text,
          firstText: found.first_text,
        }));
      },
      /**
       * DG-328 F: records the layout fold of document design `designId` once (`outcome`, the
       * stored design `documentId` it settled on, the publication it approved for `folded`);
       * false when another run recorded it first.
       */
      async recordLayoutFold({
        tenantId,
        designId,
        outcome,
        documentId = null,
        publicationId = null,
        actorId,
        requestId,
      }) {
        tx.write();
        uuid(tenantId);
        design(designId);
        if (!["folded", "nothing", "kept", "declined"].includes(outcome)) bad();
        optionalUuid(documentId);
        optionalUuid(publicationId);
        uuid(actorId);
        if (
          typeof requestId !== "string" ||
          requestId.length < 1 ||
          requestId.length > 200
        )
          bad();
        const { rows } = await tx.query(
          "INSERT INTO design_layout_folds(tenant_id,design_id,outcome,document_id,publication_id,actor_id,request_id) VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (tenant_id,design_id) DO NOTHING RETURNING tenant_id",
          [
            tenantId,
            designId,
            outcome,
            documentId,
            publicationId,
            actorId,
            requestId,
          ],
        );
        return rows.length === 1;
      },
    },
  };
}
