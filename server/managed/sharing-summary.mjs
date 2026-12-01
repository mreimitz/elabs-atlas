import {
  EVERYONE_SIGNED_IN,
  authorizeAssetSharing,
  authorizeFolderManager,
} from "./policy.mjs";

/**
 * DG-508: the sharing summary a listed folder or document carries for whoever
 * may change its sharing (owner decision 4, 2026-11-30: Personal marks the
 * shared item only, the folder header says it once, an item with extra people
 * of its own shows "+N").
 *
 * It is computed from the facts the row's own policy check already loaded (the
 * folder's grants up to its restricted boundary, the document's own grants),
 * so a listing gains no query per row. It is present only when the caller may
 * change that item's sharing (`authorizeFolderManager`, `authorizeAssetSharing`
 * with `manages` or a Co-owner grant: the access dialog's own rule), so it
 * tells nobody more than that dialog would; otherwise `undefined`.
 *
 * - `people`: distinct people and groups other than the caller who can open
 *   the item (its own grants and the grants it inherits up to its restricted
 *   boundary), Everyone signed in not counted.
 * - `everyone`: whether Everyone signed in can open it.
 * - `own`: people, groups and Everyone signed in granted on the item itself,
 *   other than the caller.
 * - `inherited`: whether anyone other than the caller reaches it through a
 *   parent folder (an inherited folder, or a document's folder).
 *
 * - `names` (added by `nameSharing`, only when resolved): the display names of
 *   the item's first two people other than the caller (its own grants first,
 *   then the inherited ones), from one local people read per listing. Groups
 *   are never named (no local store; Graph per group): they count in the
 *   client's "and N more".
 *
 * A group counts once, whoever is in it; the caller's own user grant (the
 * owner's folder-owner grant) never counts.
 */
export function folderSharing({ facts, actor, now, folderId }) {
  if (!authorizeFolderManager({ actor, folderId, facts, now }).allowed)
    return undefined;
  const folder = facts.folders?.[folderId];
  if (!folder) return undefined;
  return summary(
    actor,
    facts.grants?.[folderId] ?? [],
    folder.accessMode === "restricted"
      ? []
      : chainGrants(facts, folder.parentId),
  );
}

export function documentSharing({ facts, actor, now, documentId }) {
  const decision = authorizeAssetSharing({ actor, documentId, facts, now });
  if (!decision.allowed) return undefined;
  const doc = facts.documents?.[documentId];
  if (!doc) return undefined;
  return summary(
    actor,
    facts.assetGrants?.[documentId] ?? [],
    chainGrants(facts, doc.folderId),
  );
}

/** The grants of `folderId` and its parents up to its restricted boundary. */
function chainGrants(facts, folderId) {
  const grants = [];
  for (let current = folderId; current != null;) {
    const folder = facts.folders?.[current];
    if (!folder) break;
    grants.push(...(facts.grants?.[current] ?? []));
    if (folder.accessMode === "restricted") break;
    current = folder.parentId;
  }
  return grants;
}

function summary(actor, own, inherited) {
  const ownKeys = others(actor, own);
  const inheritedKeys = others(actor, inherited);
  const all = new Set([...ownKeys, ...inheritedKeys]);
  const everyoneKey = principalKey({ type: EVERYONE_SIGNED_IN });
  const everyone = [...all].some((key) => key.startsWith(everyoneKey));
  const result = {
    people: [...all].filter((key) => !key.startsWith(everyoneKey)).length,
    everyone,
    own: ownKeys.size,
    inherited: inheritedKeys.size > 0,
  };
  const picks = [];
  for (const { principal } of [...own, ...inherited]) {
    if (picks.length === MAX_NAMES) break;
    if (
      principal.type === "user" &&
      sameTenant(actor, principal) &&
      principal.objectId !== actor.objectId &&
      !picks.includes(principal.objectId.toLowerCase())
    )
      picks.push(principal.objectId.toLowerCase());
  }
  if (picks.length) PICKS.set(result, picks);
  return result;
}

/** At most this many names per item ("Shared with Dana, Priya and 2 more"). */
export const MAX_NAMES = 2;
// The people a summary would name, kept off the object so they never reach
// a response unless `nameSharing` resolved them.
const PICKS = new WeakMap();

/**
 * The most people one names read may ask for: the read model's
 * `subjects.displayNames` refuses more (DG-510).
 */
export const NAMES_PER_READ = 200;

/**
 * Adds `names` to every summary of one listing from as few batched reads as
 * the listing needs: `readNames(objectIds)` resolves at most `NAMES_PER_READ`
 * of the distinct people the summaries pick (at most two each) to a `Map` of
 * object id to display name. A Personal area page (its root and up to 100
 * children) can pick 202 people, so the ids go in batches (DG-510). Nothing is
 * read when no summary picks anyone. A batch whose read fails is logged
 * through `log` (`sharing-names-failed`, never an id or a name) and the
 * summaries it would have named keep their counts without those names; a
 * person the read does not know is left out.
 */
export async function nameSharing(summaries, readNames, { log } = {}) {
  const listed = summaries.filter((s) => s && PICKS.has(s));
  const ids = [...new Set(listed.flatMap((s) => PICKS.get(s)))];
  if (!ids.length) return;
  const names = new Map();
  for (let at = 0; at < ids.length; at += NAMES_PER_READ) {
    const batch = ids.slice(at, at + NAMES_PER_READ);
    try {
      for (const [id, name] of await readNames(batch)) names.set(id, name);
    } catch (error) {
      try {
        log?.({
          level: "warn",
          event: "sharing-names-failed",
          code: String(error?.code ?? error?.name ?? "error").slice(0, 64),
          people: batch.length,
        });
      } catch {
        /* Telemetry cannot change a listing. */
      }
    }
  }
  for (const s of listed) {
    const found = PICKS.get(s)
      .map((id) => names.get(id))
      .filter((name) => typeof name === "string" && name.length > 0);
    if (found.length) s.names = found;
  }
}

function others(actor, grants) {
  const keys = new Set();
  for (const { principal } of grants) {
    if (
      principal.type === "user" &&
      principal.objectId === actor.objectId &&
      sameTenant(actor, principal)
    )
      continue;
    keys.add(principalKey(principal));
  }
  return keys;
}

const sameTenant = (actor, p) =>
  p.tenantId === undefined || p.tenantId === actor.tenantId;

const principalKey = (p) =>
  p.type === EVERYONE_SIGNED_IN
    ? `${EVERYONE_SIGNED_IN}:`
    : `${p.type}:${p.tenantId ?? ""}:${p.objectId}`;
