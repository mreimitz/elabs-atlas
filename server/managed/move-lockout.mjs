import { StoreError } from "./store-errors.mjs";
import { EVERYONE_SIGNED_IN } from "./policy.mjs";

/**
 * DG-132 (owner decisions 2026-10-27): whether a move, or a change of a
 * folder's access, would lock people out of diagrams that use what changes.
 *
 * The answer is one boolean. It is true when some live diagram, component
 * or Markdown document D that pins a moved shared diagram, component or
 * Image asset C (directly, or through a chain of components) has a reader
 * P who
 *   - can open D now and still could after the change, and
 *   - can read C's folder now but could not after it.
 * P is a grant principal (a user, a group or everyone signed in), or the
 * author of a private D. The server stores no one's group memberships but
 * the caller's, so coverage is decided per principal: P reads a folder when
 * the folder's effective grants (its own and its parents' up to the first
 * restricted folder) name P or everyone signed in. Where P's access to C
 * may rest on a group P cannot be shown not to belong to, the answer warns
 * when unsure (owner decision 2026-10-27): a group that read C's folder
 * before and does not after counts as a lockout for every reader of D the
 * new folder does not name, since that reader may have read C only
 * through it.
 *
 * DG-269: a document's `::diagram`, `::story` and `::element` embeds pin
 * kind `diagram` and its Markdown images pin kind `image`, so a document
 * that embeds C, or embeds a diagram that uses C, locks its readers out the
 * same way. A pin's kind is its target's, so only components carry a chain.
 *
 * DG-288 (RS-26 study 3): a story pins each item its `story:` envelope names
 * (story-references.mjs): a shared section pins the source story (kind
 * `story`), an asset scene its diagram, component, document or Image asset.
 * So a moved shared story counts as C for every story that links one of its
 * sections, a story counts as D like a document, and a shared section
 * carries a chain as a component does: a story that links a section of a
 * story that uses C uses C.
 *
 * Nothing about D, C or P leaves this module: callers get only the boolean,
 * so the answer never reveals more than yes/no about diagrams the caller
 * cannot read.
 */

/** Diagram-to-component chains followed at most this deep. */
export const LOCKOUT_MAX_DEPTH = 32;
/** Uses examined at most; beyond this the answer is conservatively true. */
export const LOCKOUT_MAX_USES = 10000;
/** Folders examined at most (each chain up to the first restricted folder). */
const MAX_FOLDER_DEPTH = 256;

const key = (p) => JSON.stringify([p.tenantId, p.type, p.objectId]);

/**
 * The principal keys that read `folderId` under `folders` (id to
 * `{parentId, accessMode}`) and `grants` (id to principals), and whether
 * everyone signed in is among them.
 */
function readers(folderId, folders, grants) {
  const keys = new Set(),
    groups = new Set();
  let everyone = false;
  const seen = new Set();
  for (let id = folderId; id !== null && id !== undefined;) {
    const folder = folders.get(id);
    if (!folder || seen.has(id) || seen.size >= MAX_FOLDER_DEPTH)
      throw new StoreError("unavailable");
    seen.add(id);
    for (const principal of grants.get(id) ?? []) {
      keys.add(key(principal));
      if (principal.type === EVERYONE_SIGNED_IN) everyone = true;
      if (principal.type === "group") groups.add(key(principal));
    }
    if (folder.accessMode === "restricted") break;
    id = folder.parentId;
  }
  return { keys, groups, everyone };
}

const covers = (access, principalKey) =>
  access.everyone || access.keys.has(principalKey);

/**
 * The pure decision. `uses` are `{sourceId, sourceFolderId, sourceVisibility,
 * sourceAuthorObjectId, targetId, targetFolderId}` pairs (D uses moved C);
 * `before` and `after` are `{folders, grants, documentFolder(id)}` states,
 * where `documentFolder` gives a document's folder in that state.
 */
export function decideLockout({ tenantId, uses, before, after }) {
  const cache = new Map();
  const access = (state, label, folderId) => {
    const k = `${label}:${folderId}`;
    if (!cache.has(k))
      cache.set(k, readers(folderId, state.folders, state.grants));
    return cache.get(k);
  };
  for (const use of uses) {
    const sourceBefore = use.sourceFolderId,
      sourceAfter = after.documentFolder(use.sourceId, use.sourceFolderId),
      targetBefore = use.targetFolderId,
      targetAfter = after.documentFolder(use.targetId, use.targetFolderId);
    const cBefore = access(before, "before", targetBefore),
      cAfter = access(after, "after", targetAfter);
    // A group that read C before and does not after: anyone may have read C
    // only through it.
    const groupDropped =
      !cAfter.everyone &&
      [...cBefore.groups].some((group) => !cAfter.keys.has(group));
    // The diagram's readers now: its author alone when it is private.
    const people =
      use.sourceVisibility === "private"
        ? use.sourceAuthorObjectId
          ? [
              key({
                tenantId,
                type: "user",
                objectId: use.sourceAuthorObjectId,
              }),
            ]
          : []
        : [...access(before, "before", sourceBefore).keys];
    const dAfter =
      use.sourceVisibility === "private"
        ? null
        : access(after, "after", sourceAfter);
    for (const person of people) {
      // A reader who loses the diagram itself is not locked out of it by
      // its use of the component.
      if (dAfter && !covers(dAfter, person)) continue;
      if (covers(cAfter, person)) continue;
      if (covers(cBefore, person) || groupDropped) return true;
    }
  }
  return false;
}

/**
 * The moved shared diagrams, components, Image assets and stories, then
 * every live diagram, component, document or story that uses one of them
 * (directly, or through components and linked story sections), each
 * with the moved document it reaches. `null` when there are more than
 * LOCKOUT_MAX_USES such pairs.
 */
async function loadUses(tx, { documentId, folderId }) {
  const { rows } = await tx.query(
    `WITH RECURSIVE down AS (
        SELECT id, 0 AS depth FROM public.folders WHERE $2::uuid IS NOT NULL AND id=$2::uuid
        UNION ALL
        SELECT f.id, down.depth+1 FROM public.folders f JOIN down ON f.parent_id=down.id WHERE down.depth<$4),
     moved AS (
        SELECT d.id, d.folder_id FROM public.documents d
         WHERE d.deleted_at IS NULL AND d.visibility='shared' AND d.kind IN ('diagram','component','image','story')
           AND (d.id=$1::uuid OR d.folder_id IN (SELECT id FROM down))),
     uses(source_id, target_id, depth) AS (
        SELECT e.source_document_id, e.target_document_id, 1
          FROM public.reference_edges e JOIN moved m ON m.id=e.target_document_id
         WHERE e.kind IN ('diagram','image','story')
        UNION
        SELECT e.source_document_id, u.target_id, u.depth+1
          FROM uses u JOIN public.reference_edges e ON e.target_document_id=u.source_id
         WHERE e.kind IN ('diagram','story') AND u.depth<$3)
     SELECT DISTINCT u.source_id, s.folder_id AS source_folder_id, s.visibility AS source_visibility,
            (SELECT sub.object_id FROM public.revisions r JOIN public.subjects sub ON sub.id=r.actor_id
              WHERE r.document_id=s.id AND r.parent_revision_id IS NULL ORDER BY r.id LIMIT 1) AS source_author_object_id,
            u.target_id, m.folder_id AS target_folder_id
       FROM uses u
       JOIN public.documents s ON s.id=u.source_id
       JOIN moved m ON m.id=u.target_id
      WHERE s.deleted_at IS NULL AND s.kind IN ('diagram','component','doc','story') AND s.id<>u.target_id
      LIMIT $5`,
    [
      documentId ?? null,
      folderId ?? null,
      LOCKOUT_MAX_DEPTH,
      MAX_FOLDER_DEPTH,
      LOCKOUT_MAX_USES + 1,
    ],
  );
  if (rows.length > LOCKOUT_MAX_USES) return null;
  return rows.map((r) => ({
    sourceId: r.source_id,
    sourceFolderId: r.source_folder_id,
    sourceVisibility: r.source_visibility,
    sourceAuthorObjectId: r.source_author_object_id ?? null,
    targetId: r.target_id,
    targetFolderId: r.target_folder_id,
  }));
}

/** The folders of `ids` and every folder above them, with their grants. */
async function loadFolders(tx, ids) {
  const { rows } = await tx.query(
    `WITH RECURSIVE up AS (
        SELECT id, parent_id, access_mode, 0 AS depth FROM public.folders WHERE id=ANY($1::uuid[])
        UNION
        SELECT f.id, f.parent_id, f.access_mode, up.depth+1 FROM public.folders f JOIN up ON f.id=up.parent_id WHERE up.depth<$2)
     SELECT DISTINCT id, parent_id, access_mode FROM up`,
    [[...new Set(ids)], MAX_FOLDER_DEPTH],
  );
  const folders = new Map(
    rows.map((r) => [
      r.id,
      { parentId: r.parent_id ?? null, accessMode: r.access_mode },
    ]),
  );
  const { rows: grantRows } = await tx.query(
    `SELECT folder_id, tenant_id, principal_type, object_id FROM public.folder_grants WHERE folder_id=ANY($1::uuid[])`,
    [[...folders.keys()]],
  );
  const grants = new Map();
  for (const g of grantRows) {
    if (!grants.has(g.folder_id)) grants.set(g.folder_id, []);
    grants.get(g.folder_id).push({
      tenantId: g.tenant_id,
      type: g.principal_type,
      objectId: g.object_id,
    });
  }
  return { folders, grants };
}

/**
 * Whether `change` locks people out of diagrams, computed from the current
 * pins inside `tx` (the caller's transaction, so a commit decides on the
 * state it changes). `change` is one of
 *   `{kind: "document", documentId, destinationFolderId}`,
 *   `{kind: "folder", folderId, destinationFolderId}` (a folder move),
 *   `{kind: "access", folderId, accessMode, grants}` (SetGrants principals).
 */
export async function computeLockout(tx, tenantId, change) {
  const moving =
    change.kind === "document"
      ? { documentId: change.documentId }
      : { folderId: change.folderId };
  const uses = await loadUses(tx, moving);
  if (uses === null) return true;
  if (uses.length === 0) return false;
  const ids = uses.flatMap((u) => [u.sourceFolderId, u.targetFolderId]);
  if (change.kind !== "access") ids.push(change.destinationFolderId);
  const before = await loadFolders(tx, ids);
  const folders = new Map(before.folders),
    grants = new Map(before.grants);
  let documentFolder = (_id, folderId) => folderId;
  if (change.kind === "document")
    documentFolder = (id, folderId) =>
      id === change.documentId ? change.destinationFolderId : folderId;
  else if (change.kind === "folder") {
    const folder = folders.get(change.folderId);
    if (!folder) throw new StoreError("unavailable");
    folders.set(change.folderId, {
      ...folder,
      parentId: change.destinationFolderId,
    });
  } else {
    const folder = folders.get(change.folderId);
    if (!folder) return false;
    folders.set(change.folderId, { ...folder, accessMode: change.accessMode });
    grants.set(
      change.folderId,
      change.grants.map(({ principal }) => ({
        tenantId: principal.tenantId,
        type: principal.type,
        objectId: principal.objectId,
      })),
    );
  }
  return decideLockout({
    tenantId,
    uses,
    before: { ...before, documentFolder: (_id, f) => f },
    after: { folders, grants, documentFolder },
  });
}
