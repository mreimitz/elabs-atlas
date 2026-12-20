import { StoreError } from "../store-errors.mjs";
import { historySchema } from "./common.mjs";
import {
  MAX_FOLDER_DESIGN_DEPTH,
  NEAREST_ROWS,
  NEAREST_WALK,
  primeNearest,
} from "./folder-design-systems.mjs";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const bad = () => {
  throw new StoreError("invalid-input");
};
const uuid = (value) =>
  typeof value === "string" && UUID.test(value) ? value : bad();
const text = (bytes) =>
  bytes === null || bytes === undefined
    ? null
    : Buffer.from(bytes).toString("utf8");
// The folder chain of $1, itself included, bounded like areaSlots.
const ANCESTRY =
  "WITH RECURSIVE up AS (SELECT id,parent_id,0 AS depth FROM folders WHERE id=$1 UNION ALL SELECT f.id,f.parent_id,up.depth+1 FROM folders f JOIN up ON f.id=up.parent_id WHERE up.depth<256)";
// The live profile files of `kind` (migrations 048 and 057 keep at most one
// of each kind per folder).
const live = (kind) => `d.kind='${kind}' AND d.deleted_at IS NULL`;
// The live project files.
const LIVE = live("project");
const APPLICATION_STATUSES = ["open", "approved", "declined", "withdrawn"];
const APPLICATION_COLUMNS =
  "id,project_document_id,applicant_subject_id,note,status,created_at,decided_by,decided_at,comment";
const application = (r) => ({
  id: r.id,
  projectDocumentId: r.project_document_id,
  applicantId: r.applicant_subject_id,
  note: r.note,
  status: r.status,
  createdAt: new Date(r.created_at).toISOString(),
  decidedBy: r.decided_by ?? null,
  decidedAt: r.decided_at ? new Date(r.decided_at).toISOString() : null,
  comment: r.comment ?? null,
});
const ids = (values, max = 1000) => {
  if (!Array.isArray(values) || values.length > max) bad();
  values.forEach(uuid);
  return [...new Set(values)];
};

// The live profile files of `condition` in `folderIds` (at most 1,000).
async function profileFiles(tx, folderIds, condition) {
  if (!Array.isArray(folderIds) || folderIds.length > 1000) bad();
  folderIds.forEach(uuid);
  if (!folderIds.length) return [];
  const { rows } = await tx.query(
    `SELECT d.folder_id,d.id,d.kind,d.title,d.owner_id,d.visibility,d.publication_id,
            COALESCE(pr.source_bytes,hr.source_bytes) AS source_bytes
       FROM documents d
       JOIN revisions hr ON hr.document_id=d.id AND hr.id=d.head_revision_id
       LEFT JOIN publications p ON p.id=d.publication_id
       LEFT JOIN revisions pr ON pr.document_id=p.revision_document_id AND pr.id=p.revision_id
      WHERE d.folder_id=ANY($1::uuid[]) AND ${condition}`,
    [[...new Set(folderIds)]],
  );
  return rows;
}
const profileFile = (r) => ({
  folderId: r.folder_id,
  documentId: r.id,
  title: r.title,
  ownerId: r.owner_id,
  visibility: r.visibility,
  publicationId: r.publication_id ?? null,
  text: text(r.source_bytes),
});
// DG-337: the live project and product files of `folderIds`, in one
// statement where `profilesOf` of each repository took one each.
const PROFILE_KINDS = ["project", "product"];
const LIVE_PROFILES = `d.kind IN ('project','product') AND d.deleted_at IS NULL`;
// DG-337: the folders' tags ('t') and their project and product files ('f'), one statement.
const TAG_AND_FILE_ROWS = `SELECT 't' AS batch_kind,t.folder_id,t.label,t.position,t.tag_key,
                  NULL AS id,NULL AS kind,NULL AS title,NULL AS owner_id,NULL AS visibility,NULL AS publication_id,NULL AS source_bytes`;
const FILE_ROWS = `SELECT 'f',d.folder_id,NULL,NULL,NULL,d.id,d.kind,d.title,d.owner_id,d.visibility,d.publication_id,
                  COALESCE(pr.source_bytes,hr.source_bytes)`;
const FILE_FROM = `FROM documents d
             JOIN revisions hr ON hr.document_id=d.id AND hr.id=d.head_revision_id
             LEFT JOIN publications p ON p.id=d.publication_id
             LEFT JOIN revisions pr ON pr.document_id=p.revision_document_id AND pr.id=p.revision_id
            WHERE d.folder_id=ANY($1::uuid[]) AND ${LIVE_PROFILES}`;
const PROFILES_AND_TAGS = `${TAG_AND_FILE_ROWS}
             FROM folder_tags t WHERE t.folder_id=ANY($1::uuid[])
           UNION ALL
           ${FILE_ROWS}
             ${FILE_FROM}
           ORDER BY batch_kind DESC,folder_id,position,tag_key`;
// DG-611-c: the same rows and each folder's nearest folder design system ('n', the start folder
// in `folder_id`), as folder-design-systems.mjs NEAREST answers it. The design columns are typed
// in the first branch: a set operation resolves its column types pair by pair.
const PROFILES_TAGS_AND_DESIGNS = `WITH RECURSIVE ${NEAREST_WALK}
           ${TAG_AND_FILE_ROWS},
                  NULL::uuid AS design_folder_id,NULL::uuid AS package_id,NULL::uuid AS set_by,NULL::timestamptz AS set_at,NULL::integer AS depth
             FROM folder_tags t WHERE t.folder_id=ANY($1::uuid[])
           UNION ALL
           ${FILE_ROWS},NULL,NULL,NULL,NULL,NULL
             ${FILE_FROM}
           UNION ALL
           SELECT 'n',n.start_id,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,n.folder_id,n.package_id,n.set_by,n.set_at,n.depth
             FROM (${NEAREST_ROWS}) n
           ORDER BY batch_kind DESC,folder_id,position,tag_key`;

/**
 * The folder reads of one profile kind (DG-260 projects, DG-256 products):
 * a profile folder is a folder whose direct documents include a live
 * document of `kind`; `slot` is the kind's Public home. Reads only; the
 * services decide who may see what. `kind` and `slot` are code constants,
 * never input.
 */
function profileFolderReads(tx, kind, slot) {
  const LIVE = live(kind);
  return {
    /** The live project file of a folder: `{ id, title }`, or null. */
    async inFolder(folderId) {
      uuid(folderId);
      const { rows } = await tx.query(
        `SELECT d.id,d.title FROM documents d WHERE d.folder_id=$1 AND ${LIVE}`,
        [folderId],
      );
      return rows[0] ? { id: rows[0].id, title: rows[0].title } : null;
    },
    /**
     * Whether a project folder sits strictly above `folderId` or strictly
     * below `below` (default `folderId`): a project file placed into
     * `folderId`, or a folder holding `below` moved there, would nest one
     * project folder inside another.
     */
    async nested(folderId, below = folderId) {
      uuid(folderId);
      uuid(below);
      const { rows } = await tx.query(
        `${ANCESTRY}, down AS (SELECT id,0 AS depth FROM folders WHERE id=$2 UNION ALL SELECT f.id,down.depth+1 FROM folders f JOIN down ON f.parent_id=down.id WHERE down.depth<256)
         SELECT EXISTS(SELECT 1 FROM up JOIN documents d ON d.folder_id=up.id WHERE up.depth>0 AND ${LIVE})
             OR EXISTS(SELECT 1 FROM down JOIN documents d ON d.folder_id=down.id WHERE down.depth>0 AND ${LIVE}) AS nested`,
        [folderId, below],
      );
      return rows[0]?.nested === true;
    },
    /**
     * Whether a live project file sits in `folderId` or any folder above
     * it: a folder holding a project moved into `folderId` would nest.
     */
    async atOrAbove(folderId) {
      uuid(folderId);
      const { rows } = await tx.query(
        `${ANCESTRY} SELECT EXISTS(SELECT 1 FROM up JOIN documents d ON d.folder_id=up.id WHERE ${LIVE}) AS found`,
        [folderId],
      );
      return rows[0]?.found === true;
    },
    /**
     * Whether `folderId` holds anything besides document `documentId`: a
     * live document or a live sub-folder (a project file moves out of its
     * folder alone only from an otherwise empty folder; a sub-folder in the
     * Trash, GitHub #16, does not count).
     */
    async othersInFolder(folderId, documentId) {
      uuid(folderId);
      uuid(documentId);
      const { rows } = await tx.query(
        "SELECT EXISTS(SELECT 1 FROM documents WHERE folder_id=$1 AND id<>$2 AND deleted_at IS NULL) OR EXISTS(SELECT 1 FROM folders WHERE parent_id=$1 AND deleted_at IS NULL) AS occupied",
        [folderId, documentId],
      );
      return rows[0]?.occupied === true;
    },
    /** Whether any live project file sits in `folderId` or below it. */
    async anyBelow(folderId) {
      uuid(folderId);
      const { rows } = await tx.query(
        `WITH RECURSIVE down AS (SELECT id,0 AS depth FROM folders WHERE id=$1 UNION ALL SELECT f.id,down.depth+1 FROM folders f JOIN down ON f.parent_id=down.id WHERE down.depth<256)
         SELECT EXISTS(SELECT 1 FROM down JOIN documents d ON d.folder_id=down.id WHERE ${LIVE}) AS found`,
        [folderId],
      );
      return rows[0]?.found === true;
    },
    /**
     * The grants of a folder in the shape `folders.replacePolicy` takes
     * (`[{ id, role, principal: { tenantId, type, objectId } }]`).
     */
    async grantsOf(folderId) {
      uuid(folderId);
      const { rows } = await tx.query(
        "SELECT id,role,tenant_id,principal_type,object_id FROM folder_grants WHERE folder_id=$1 ORDER BY id",
        [folderId],
      );
      return rows.map((g) => ({
        id: g.id,
        role: g.role,
        principal: {
          tenantId: g.tenant_id,
          type: g.principal_type,
          objectId: g.object_id,
        },
      }));
    },
    /** Whether folder `id` is `ancestorId` or below it. */
    async isBelow(id, ancestorId) {
      uuid(id);
      uuid(ancestorId);
      const { rows } = await tx.query(
        `${ANCESTRY} SELECT EXISTS(SELECT 1 FROM up WHERE id=$2) AS below`,
        [id, ancestorId],
      );
      return rows[0]?.below === true;
    },
    /**
     * The live project file of each of `folderIds` that has one:
     * `[{ folderId, documentId, title, ownerId, visibility, publicationId,
     * text }]`, `text` the current publication's source when there is one,
     * else the head's.
     */
    async profilesOf(folderIds) {
      return (await profileFiles(tx, folderIds, LIVE)).map(profileFile);
    },
    /**
     * Every live project file below Public/Projects: `[{ documentId,
     * folderId, title, publicationId, text }]`, `text` its current
     * publication's source, else its head's (the slug rule reads it).
     */
    async publicProfiles() {
      const { rows } = await tx.query(
        `WITH RECURSIVE down AS (SELECT id,0 AS depth FROM folders WHERE slot='${slot}' UNION ALL SELECT f.id,down.depth+1 FROM folders f JOIN down ON f.parent_id=down.id WHERE down.depth<256)
         SELECT d.id,d.folder_id,d.title,d.publication_id,COALESCE(pr.source_bytes,hr.source_bytes) AS source_bytes
           FROM down JOIN documents d ON d.folder_id=down.id
           JOIN revisions hr ON hr.document_id=d.id AND hr.id=d.head_revision_id
           LEFT JOIN publications p ON p.id=d.publication_id
           LEFT JOIN revisions pr ON pr.document_id=p.revision_document_id AND pr.id=p.revision_id
          WHERE ${LIVE}
          ORDER BY d.id
          LIMIT 10001`,
      );
      if (rows.length > 10000) throw new StoreError("read-budget-exceeded");
      return rows.map((r) => ({
        documentId: r.id,
        folderId: r.folder_id,
        title: r.title,
        publicationId: r.publication_id,
        text: text(r.source_bytes),
      }));
    },

    /**
     * DG-262: the live project file directly in `folderId`:
     * `{ documentId, headText }`, or null.
     */
    async fileInFolder(folderId) {
      uuid(folderId);
      const { rows } = await tx.query(
        `SELECT d.id,hr.source_bytes FROM documents d
           JOIN revisions hr ON hr.document_id=d.id AND hr.id=d.head_revision_id
          WHERE d.folder_id=$1 AND ${LIVE}`,
        [folderId],
      );
      return rows[0]
        ? { documentId: rows[0].id, headText: text(rows[0].source_bytes) }
        : null;
    },

    /** DG-262: the head text of live project file `documentId`, or null. */
    async headText(documentId) {
      uuid(documentId);
      const { rows } = await tx.query(
        `SELECT hr.source_bytes FROM documents d
           JOIN revisions hr ON hr.document_id=d.id AND hr.id=d.head_revision_id
          WHERE d.id=$1 AND ${LIVE}`,
        [documentId],
      );
      return rows[0] ? text(rows[0].source_bytes) : null;
    },
  };
}

/**
 * Project folders (DG-260, RS-23 contract §2 and §3): the reads the profile
 * rules need, by folder. A project folder is a folder whose direct documents
 * include a live document of kind `project`. Reads only; the services decide
 * who may see what.
 */
export function projectRepositories(tx) {
  return {
    projects: {
      ...profileFolderReads(tx, "project", "public-projects"),
      /**
       * DG-337: `profilesOf` of the project and the product repositories
       * at once (one statement): `{ project: [...], product: [...] }`.
       */
      async profilesByKind(folderIds) {
        const found = Object.fromEntries(PROFILE_KINDS.map((k) => [k, []]));
        for (const r of await profileFiles(tx, folderIds, LIVE_PROFILES))
          found[r.kind].push(profileFile(r));
        return found;
      },
      /**
       * DG-337: `profilesByKind` and the folders' tags in one statement (it
       * was two): `{ project, product, tags }`, `tags` as the tag
       * repository's `folderTags` returns them (`{ [id]: [label, ...] }`,
       * every folder, labels in position order).
       *
       * DG-611-c (RS-28: the navigation area stays at 8 statements): in a
       * read-only transaction on a schema with folder design systems, the
       * same statement also loads each folder's nearest design system and
       * hands it to the folder design system repository
       * (folder-design-systems.mjs `primeNearest`), so the listing's
       * `nearest` for these folders sends no statement of its own. The
       * answer is unchanged.
       */
      async profilesAndFolderTags(folderIds) {
        if (!Array.isArray(folderIds) || folderIds.length > 1000) bad();
        folderIds.forEach(uuid);
        const unique = [...new Set(folderIds)];
        const found = Object.fromEntries(PROFILE_KINDS.map((k) => [k, []])),
          tags = Object.fromEntries(unique.map((id) => [id, []]));
        if (!unique.length) return { ...found, tags };
        const designs =
          typeof tx.canWrite === "function" &&
          tx.canWrite() === false &&
          (await historySchema(tx)).folderDesignSystems === true;
        const { rows } = await tx.query(
          designs ? PROFILES_TAGS_AND_DESIGNS : PROFILES_AND_TAGS,
          designs ? [unique, MAX_FOLDER_DESIGN_DEPTH] : [unique],
        );
        const nearest = [];
        for (const r of rows)
          if (r.batch_kind === "t") tags[r.folder_id].push(r.label);
          else if (r.batch_kind === "n")
            nearest.push({
              start_id: r.folder_id,
              folder_id: r.design_folder_id,
              package_id: r.package_id,
              set_by: r.set_by,
              set_at: r.set_at,
              depth: r.depth,
            });
          else found[r.kind].push(profileFile(r));
        if (designs) primeNearest(tx, unique, nearest);
        return { ...found, tags };
      },
      /**
       * Candidate project files for a list (listProjects), newest activity
       * first: `[{ documentId, folderId, ownerId, authorId, visibility,
       * version, publicationId, headRevisionId, title, headText,
       * publicationText, lastActivityAt, cursorAt, area }]`, `area` `public`
       * below Public/Projects or `personal` anywhere in a Personal area (DG-297).
       * `personalOwnerId` limits Personal ones to that person's area (null:
       * none). `words` (search, at most 16) keeps only files whose indexed
       * text (document_search_text: the publication's row when there is a
       * publication, else the head's) holds every word, or whose row is not
       * extracted yet; the caller still matches the text. Visibility to the
       * caller is the service's. DG-337: each also carries its folder's
       * tags (`folderTags`, labels in position order) and whether the tag
       * adoption has finished (`tagsAdopted`), so a list reads neither on
       * its own.
       */
      async candidates({
        personalOwnerId = null,
        after = null,
        limit,
        words = null,
      }) {
        if (personalOwnerId !== null) uuid(personalOwnerId);
        if (!Number.isSafeInteger(limit) || limit < 1 || limit > 1001) bad();
        if (after !== null) {
          if (typeof after?.at !== "string") bad();
          uuid(after.id);
        }
        if (
          words !== null &&
          (!Array.isArray(words) ||
            !words.length ||
            words.length > 16 ||
            words.some((w) => typeof w !== "string" || !w || w.length > 512))
        )
          bad();
        const values = [
          personalOwnerId,
          after?.at ?? null,
          after?.id ?? null,
          limit,
        ];
        // DG-319: a word may also be in one of the project folder's tags
        // (the project's tags), read through the folder_tags key.
        const likes = (words ?? []).map((w) => {
          values.push(`%${w.replace(/[\\%_]/g, "\\$&")}%`);
          return `(t.search_text LIKE $${values.length} OR EXISTS(SELECT 1 FROM folder_tags ft WHERE ft.folder_id=d.folder_id AND ft.tag_key LIKE $${values.length}))`;
        });
        const indexed = likes.length
          ? `AND EXISTS(SELECT 1 FROM document_search_text t WHERE t.document_id=d.id AND t.source=CASE WHEN d.publication_id IS NULL THEN 'head' ELSE 'publication' END AND (NOT t.extracted OR (${likes.join(" AND ")})))`
          : "";
        const { rows } = await tx.query(
          `WITH RECURSIVE homes AS (
              SELECT id, 'public'::text AS area, 0 AS depth FROM folders WHERE slot='public-projects'
              UNION ALL
              SELECT r.id, 'personal'::text, 0 FROM folders r
               WHERE $1::uuid IS NOT NULL AND r.personal_owner_id=$1::uuid),
            down AS (SELECT id,area,depth FROM homes UNION ALL SELECT f.id,down.area,down.depth+1 FROM folders f JOIN down ON f.parent_id=down.id WHERE down.depth<256),
            rows AS (
              SELECT d.id,d.folder_id,d.owner_id,d.visibility,d.version,d.publication_id,d.head_revision_id,d.title,down.area,
                     (SELECT r.actor_id FROM revisions r WHERE r.document_id=d.id AND r.parent_revision_id IS NULL ORDER BY r.id LIMIT 1) AS author_id,
                     hr.source_bytes AS head_bytes, pr.source_bytes AS publication_bytes,
                     COALESCE(p.created_at,hr.created_at) AS activity
                FROM down JOIN documents d ON d.folder_id=down.id
                JOIN revisions hr ON hr.document_id=d.id AND hr.id=d.head_revision_id
                LEFT JOIN publications p ON p.id=d.publication_id
                LEFT JOIN revisions pr ON pr.document_id=p.revision_document_id AND pr.id=p.revision_id
               WHERE ${LIVE} ${indexed})
           SELECT l.*,
                  (SELECT COALESCE(array_agg(ft.label ORDER BY ft.position,ft.tag_key),'{}') FROM folder_tags ft WHERE ft.folder_id=l.folder_id) AS folder_tags,
                  COALESCE((SELECT adopted_at IS NOT NULL FROM tag_adoption_state WHERE singleton),false) AS tags_adopted
             FROM (SELECT *, activity::text AS activity_key FROM rows
                    WHERE $2::timestamptz IS NULL OR (activity,id) < ($2::timestamptz,$3::uuid)
                    ORDER BY activity DESC, id DESC
                    LIMIT $4) l
            ORDER BY l.activity DESC, l.id DESC`,
          values,
        );
        return rows.map((r) => ({
          documentId: r.id,
          folderId: r.folder_id,
          ownerId: r.owner_id,
          authorId: r.author_id ?? null,
          visibility: r.visibility,
          version: String(r.version),
          publicationId: r.publication_id ?? null,
          headRevisionId: r.head_revision_id,
          title: r.title,
          area: r.area,
          headText: text(r.head_bytes),
          publicationText: text(r.publication_bytes),
          lastActivityAt: new Date(r.activity).toISOString(),
          // The exact database time, for the cursor (microseconds).
          cursorAt: r.activity_key,
          // DG-337: the folder's tags as the tag repository's `folderTags`
          // has them, and whether the tag adoption has finished
          // (`adoptionDone`), read in this statement.
          folderTags: r.folder_tags,
          tagsAdopted: r.tags_adopted === true,
        }));
      },

      /**
       * DG-262: the live project file in `folderId` or the nearest folder
       * above it (the project a document of that folder belongs to):
       * `{ documentId, folderId, headText, publicationText }`, or null.
       */
      async enclosing(folderId) {
        uuid(folderId);
        const { rows } = await tx.query(
          `${ANCESTRY}
           SELECT d.id,d.folder_id,hr.source_bytes AS head_bytes,pr.source_bytes AS publication_bytes
             FROM up JOIN documents d ON d.folder_id=up.id
             JOIN revisions hr ON hr.document_id=d.id AND hr.id=d.head_revision_id
             LEFT JOIN publications p ON p.id=d.publication_id
             LEFT JOIN revisions pr ON pr.document_id=p.revision_document_id AND pr.id=p.revision_id
            WHERE ${LIVE}
            ORDER BY up.depth, d.id
            LIMIT 1`,
          [folderId],
        );
        const r = rows[0];
        return r
          ? {
              documentId: r.id,
              folderId: r.folder_id,
              headText: text(r.head_bytes),
              publicationText: text(r.publication_bytes),
            }
          : null;
      },

      // DG-262 (RS-23 contract §4, §5): follows. A project's members follow
      // it implicitly and are not stored; these are the explicit rows only.

      /** The explicit followers of project `documentId`, as subject ids. */
      async followers(documentId) {
        uuid(documentId);
        const { rows } = await tx.query(
          "SELECT subject_id FROM project_follows WHERE project_document_id=$1 ORDER BY created_at,subject_id LIMIT 10001",
          [documentId],
        );
        if (rows.length > 10000) throw new StoreError("read-budget-exceeded");
        return rows.map((r) => r.subject_id);
      },
      /** The explicit followers of each of `documentIds`: Map id to ids. */
      async followersOf(documentIds) {
        const list = ids(documentIds);
        const out = new Map(list.map((id) => [id, []]));
        if (!list.length) return out;
        const { rows } = await tx.query(
          "SELECT project_document_id,subject_id FROM project_follows WHERE project_document_id=ANY($1::uuid[]) ORDER BY created_at,subject_id LIMIT 100001",
          [list],
        );
        if (rows.length > 100000) throw new StoreError("read-budget-exceeded");
        for (const r of rows) out.get(r.project_document_id).push(r.subject_id);
        return out;
      },
      /**
       * DG-337: `followersOf(documentIds)` and the display names of
       * `subjectIds` (as `comments.people` reads them: any subject) in one
       * statement (it was two): `{ followers, people }`, `followers` a Map
       * of each id to its explicit followers in `followersOf`'s order,
       * `people` `[{ id, displayName }]` by id.
       */
      async followersAndPeople(documentIds, subjectIds) {
        const list = ids(documentIds),
          wanted = ids(subjectIds);
        const followers = new Map(list.map((id) => [id, []])),
          people = [];
        if (!list.length && !wanted.length) return { followers, people };
        const { rows } = await tx.query(
          `SELECT * FROM (SELECT 'f' AS batch_kind,project_document_id,subject_id,NULL::text AS display_name,created_at
                            FROM project_follows WHERE project_document_id=ANY($1::uuid[])
                           ORDER BY created_at,subject_id LIMIT 100001) f
           UNION ALL
           SELECT 'p',NULL,id,display_name,NULL FROM public.subjects WHERE id=ANY($2::uuid[])
           ORDER BY batch_kind,created_at,subject_id`,
          [list, wanted],
        );
        if (rows.filter((r) => r.batch_kind === "f").length > 100000)
          throw new StoreError("read-budget-exceeded");
        for (const r of rows)
          if (r.batch_kind === "f")
            followers.get(r.project_document_id).push(r.subject_id);
          else people.push({ id: r.subject_id, displayName: r.display_name });
        return { followers, people };
      },
      /** The project ids `subjectId` follows explicitly. */
      async followedBy(subjectId) {
        uuid(subjectId);
        const { rows } = await tx.query(
          "SELECT project_document_id FROM project_follows WHERE subject_id=$1 LIMIT 10001",
          [subjectId],
        );
        if (rows.length > 10000) throw new StoreError("read-budget-exceeded");
        return new Set(rows.map((r) => r.project_document_id));
      },
      /** Records that `subjectId` follows `documentId` (idempotent). */
      async follow(documentId, subjectId) {
        uuid(documentId);
        uuid(subjectId);
        tx.write();
        await tx.query(
          "INSERT INTO project_follows (project_document_id,subject_id) VALUES ($1,$2) ON CONFLICT DO NOTHING",
          [documentId, subjectId],
        );
      },
      /** Removes `subjectId`'s follow of `documentId` (idempotent). */
      async unfollow(documentId, subjectId) {
        uuid(documentId);
        uuid(subjectId);
        tx.write();
        await tx.query(
          "DELETE FROM project_follows WHERE project_document_id=$1 AND subject_id=$2",
          [documentId, subjectId],
        );
      },

      // DG-262 (RS-23 contract §4): applications to contribute. A row is
      // inserted open and decided once; it is never deleted here.

      /**
       * Inserts an open application: `{ id, projectDocumentId, applicantId,
       * note, status, createdAt, decidedBy, decidedAt, comment }`. A second
       * open one of the same applicant and project violates the partial
       * unique index (a conflict).
       */
      async insertApplication({ id, projectDocumentId, applicantId, note }) {
        uuid(id);
        uuid(projectDocumentId);
        uuid(applicantId);
        if (typeof note !== "string" || note.length > 1000) bad();
        tx.write();
        const { rows } = await tx.query(
          `INSERT INTO project_applications (id,project_document_id,applicant_subject_id,note)
           VALUES ($1,$2,$3,$4) RETURNING ${APPLICATION_COLUMNS}`,
          [id, projectDocumentId, applicantId, note],
        );
        return application(rows[0]);
      },
      /** One application, or null. */
      async application(id) {
        uuid(id);
        const { rows } = await tx.query(
          `SELECT ${APPLICATION_COLUMNS} FROM project_applications WHERE id=$1`,
          [id],
        );
        return rows[0] ? application(rows[0]) : null;
      },
      /**
       * The applications of project `projectDocumentId`, newest first,
       * optionally of one `status` and one `applicantId`; at most 1,000.
       */
      async applications(
        projectDocumentId,
        { status = null, applicantId = null } = {},
      ) {
        uuid(projectDocumentId);
        if (status !== null && !APPLICATION_STATUSES.includes(status)) bad();
        if (applicantId !== null) uuid(applicantId);
        const { rows } = await tx.query(
          `SELECT ${APPLICATION_COLUMNS} FROM project_applications
            WHERE project_document_id=$1
              AND ($2::text IS NULL OR status=$2::text)
              AND ($3::uuid IS NULL OR applicant_subject_id=$3::uuid)
            ORDER BY created_at DESC, id DESC LIMIT 1000`,
          [projectDocumentId, status, applicantId],
        );
        return rows.map(application);
      },
      /**
       * Decides open application `id`: `status` approved, declined or
       * withdrawn, by `deciderId`, with `comment` (null for none). Returns
       * the decided row, or null when it was not open (already decided).
       */
      async decideApplication({ id, status, deciderId, comment = null }) {
        uuid(id);
        uuid(deciderId);
        if (!["approved", "declined", "withdrawn"].includes(status)) bad();
        if (
          comment !== null &&
          (typeof comment !== "string" || comment.length > 1000)
        )
          bad();
        tx.write();
        const { rows } = await tx.query(
          `UPDATE project_applications
              SET status=$2, decided_by=$3, decided_at=clock_timestamp(), comment=$4
            WHERE id=$1 AND status='open'
            RETURNING ${APPLICATION_COLUMNS}`,
          [id, status, deciderId, comment],
        );
        return rows[0] ? application(rows[0]) : null;
      },
    },
    // DG-256 (RS-22 contract §5, §6): product folders, which nest.
    products: {
      ...profileFolderReads(tx, "product", "public-products"),
      /**
       * Where folder `id` sits relative to product folder `productFolderId`
       * (RS-22 contract §3 "Below the product"): "below" when it is that
       * folder or below it and no other product folder lies between them
       * (`id` itself included), "sub" when one does (a sub-product's
       * folder), "outside" otherwise.
       */
      async placeBelow(id, productFolderId) {
        uuid(id);
        uuid(productFolderId);
        const { rows } = await tx.query(
          `${ANCESTRY}, anchor AS (SELECT depth FROM up WHERE id=$2)
           SELECT (SELECT depth FROM anchor) AS top,
                  EXISTS(SELECT 1 FROM up JOIN documents d ON d.folder_id=up.id
                          WHERE up.depth<(SELECT depth FROM anchor) AND ${live("product")}) AS sub`,
          [id, productFolderId],
        );
        if (rows[0]?.top === null || rows[0]?.top === undefined)
          return "outside";
        return rows[0].sub === true ? "sub" : "below";
      },
      /**
       * Whether revision `revisionId` links an `image/svg+xml` object (an
       * Image asset a product's `defaults.icon` may name).
       */
      async linksSvg(revisionId) {
        uuid(revisionId);
        const { rows } = await tx.query(
          "SELECT EXISTS(SELECT 1 FROM revision_assets l JOIN asset_objects a ON a.id=l.asset_id WHERE l.revision_id=$1 AND a.content_type='image/svg+xml') AS svg",
          [revisionId],
        );
        return rows[0]?.svg === true;
      },
      /**
       * DG-258 (RS-22 contract §9): the SVG object of the current
       * publication of the live Image asset `documentId`: `{ contentHash,
       * bytes }`, or null (no such asset, unpublished, trashed, not one SVG
       * object). Readability is the service's.
       */
      async publishedSvg(documentId) {
        uuid(documentId);
        const { rows } = await tx.query(
          "SELECT a.content_hash,b.bytes FROM documents d JOIN publications p ON p.id=d.publication_id JOIN revision_assets l ON l.revision_id=p.revision_id JOIN asset_objects a ON a.id=l.asset_id JOIN asset_bytes b ON b.object_key=a.object_key WHERE d.id=$1 AND d.kind='image' AND d.deleted_at IS NULL AND a.content_type='image/svg+xml' LIMIT 2",
          [documentId],
        );
        return rows.length === 1
          ? {
              contentHash: rows[0].content_hash,
              bytes: new Uint8Array(rows[0].bytes),
            }
          : null;
      },
      /** The id of Public/Products, or null before the area exists. */
      async publicHome() {
        const { rows } = await tx.query(
          "SELECT id FROM folders WHERE slot='public-products'",
        );
        return rows[0]?.id ?? null;
      },
      /**
       * The folders strictly below `rootId` down to `maxDepth` levels (1 to
       * 16), each with its live product file if it has one: `[{ folderId,
       * parentId, name, depth, product: { documentId, title, ownerId,
       * visibility, publicationId, headRevisionId, headText,
       * publicationText } | null }]`, parents before children. Readability
       * is the service's; a folder in the Trash (GitHub #16) and everything
       * below it is left out here already.
       */
      async subtree(rootId, maxDepth) {
        uuid(rootId);
        if (!Number.isSafeInteger(maxDepth) || maxDepth < 1 || maxDepth > 16)
          bad();
        const { rows } = await tx.query(
          `WITH RECURSIVE down AS (
              SELECT f.id,f.parent_id,f.name,1 AS depth FROM folders f WHERE f.parent_id=$1 AND f.deleted_at IS NULL
              UNION ALL
              SELECT f.id,f.parent_id,f.name,down.depth+1 FROM folders f JOIN down ON f.parent_id=down.id WHERE f.deleted_at IS NULL AND down.depth<$2)
           SELECT down.id AS folder_id,down.parent_id,down.name,down.depth,
                  d.id AS document_id,d.title,d.owner_id,d.visibility,d.publication_id,d.head_revision_id,
                  hr.source_bytes AS head_bytes, pr.source_bytes AS publication_bytes
             FROM down
             LEFT JOIN documents d ON d.folder_id=down.id AND ${live("product")}
             LEFT JOIN revisions hr ON hr.document_id=d.id AND hr.id=d.head_revision_id
             LEFT JOIN publications p ON p.id=d.publication_id
             LEFT JOIN revisions pr ON pr.document_id=p.revision_document_id AND pr.id=p.revision_id
            ORDER BY down.depth, down.name, down.id
            LIMIT 5001`,
          [rootId, maxDepth],
        );
        if (rows.length > 5000) throw new StoreError("read-budget-exceeded");
        return rows.map((r) => ({
          folderId: r.folder_id,
          parentId: r.parent_id,
          name: r.name,
          depth: r.depth,
          product: r.document_id
            ? {
                documentId: r.document_id,
                title: r.title,
                ownerId: r.owner_id,
                visibility: r.visibility,
                publicationId: r.publication_id ?? null,
                headRevisionId: r.head_revision_id,
                headText: text(r.head_bytes),
                publicationText: text(r.publication_bytes),
              }
            : null,
        }));
      },
    },
  };
}
