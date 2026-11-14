// DG-337 (RS-28 option C): the folder tree's access shape and the role maps
// computed from it, kept in process memory between requests.
//
// What is cached is exactly what the policy epoch covers: every write to a
// folder's place (parent, access mode, slot, Personal owner, Trash), its
// owners or its grants needs the policy lock (`tx.policyWrite`), and the
// store advances `policy_state.epoch` when such a transaction commits. A
// transaction reads the epoch under the same lock (FOR SHARE), so a tree
// cached for (tenant, epoch) is the tree that transaction sees. Names,
// versions, display names and administrator state are not epoch-bound and
// are never cached here; owner object IDs never change (unique per tenant).
//
// Pure: no database, no filesystem. The read models load a snapshot
// (`folders.accessTree`); `computeRoleMap` decides every folder with the
// unchanged policy (`effectiveFolderAccess`) on the same facts a folder's
// own load would build.
import { effectiveFolderAccess } from "./policy.mjs";
import { bindAdministratorEvidence, touchesPublicArea } from "./facts.mjs";
import { curatedRootSlot } from "./area-slots.mjs";

/**
 * A tenant past this many folders keeps today's ancestry walks and
 * per-folder loads. The one bound every tree read uses (the role map, the
 * listings' `folderRoles`, the area pages and the view batches).
 */
export const ROLE_MAP_FOLDERS = 5000;
/** The same bound, under the name the read models import. */
export const ROLE_MAP_TREE_FOLDERS = ROLE_MAP_FOLDERS;
// The marker a too-large tree is cached as, so its tenant does not re-count
// its folders on every request of the same epoch.
export const TREE_TOO_LARGE = Object.freeze({ tooLarge: true });

const epochOf = (epoch) => {
  if (typeof epoch === "bigint") return epoch;
  if (
    (typeof epoch === "string" && /^\d{1,19}$/.test(epoch)) ||
    Number.isSafeInteger(epoch)
  )
    return BigInt(epoch);
  return null;
};
// Keys and values a JSON of sorted keys names exactly.
function stable(v) {
  if (Array.isArray(v)) return v.map(stable);
  if (v instanceof Date) return v.toISOString();
  if (v && typeof v === "object")
    return Object.fromEntries(
      Object.keys(v)
        .sort()
        .map((k) => [k, stable(v[k])]),
    );
  return v;
}
const digest = (v) => JSON.stringify(stable(v));
// UUID text in the order PostgreSQL sorts the uuid type (lowercase hex).
const byId = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
/**
 * A key naming every piece of an actor's evidence (session, identity
 * version, groups, times), for memos that must never answer one actor's
 * evidence with another's.
 */
export const actorDigest = (actor) => digest(actor ?? null);

/**
 * The access shape of one tenant's tree from the rows `folders.accessTree`
 * reads (snake_case): `folders` (id, parent_id, access_mode,
 * personal_owner_id, slot, deleted_at, deleted_root_id), `owners` (folder_id, subject_id,
 * tenant_id, object_id of the subject) and `grants` (folder_id, id,
 * tenant_id, principal_type, object_id, role, provisioned). A folder a
 * folder read would refuse (no owner, an owner or grant of another tenant,
 * an owner without a subject) is marked `invalid`: no role map entry
 * answers for it or below it, so its own load decides (and refuses) as
 * before.
 */
export function treeSnapshot(tenantId, { folders, owners, grants }) {
  const tenant = tenantId.toLowerCase(),
    nodes = new Map(),
    ownerObjects = new Map(),
    folderGrants = new Map();
  for (const f of folders) {
    nodes.set(f.id, {
      id: f.id,
      parentId: f.parent_id ?? null,
      accessMode: f.access_mode,
      personalOwnerId: f.personal_owner_id ?? null,
      slot: f.slot ?? null,
      // Only whether a folder is in the Trash, and its Trash entry, reach a
      // decision; the time is kept as read. A deleted folder of a tree read
      // without its Trash entry (`deleted_root_id`) is left to its own load.
      // `folders.accessTree` selects deleted_root_id (null on the older
      // schemas without the column), so a folder in the Trash is decided
      // from the cached tree like any other.
      deletedAt: f.deleted_at ?? null,
      deletedRootId: f.deleted_root_id ?? null,
      ownerIds: [],
      invalid:
        (f.deleted_at ?? null) !== null && !Object.hasOwn(f, "deleted_root_id"),
    });
    folderGrants.set(f.id, []);
  }
  for (const o of owners) {
    const n = nodes.get(o.folder_id);
    if (!n) continue;
    if (o.tenant_id !== tenant || typeof o.object_id !== "string")
      n.invalid = true;
    else {
      n.ownerIds.push(o.subject_id);
      ownerObjects.set(o.subject_id, o.object_id);
    }
  }
  for (const g of grants) {
    const n = nodes.get(g.folder_id);
    if (!n) continue;
    if (g.tenant_id !== tenant) n.invalid = true;
    folderGrants.get(g.folder_id).push({
      id: g.id,
      role: g.role,
      principal: {
        tenantId: g.tenant_id,
        type: g.principal_type,
        objectId: g.object_id,
      },
      ...(g.provisioned === true && { provisioned: true }),
    });
  }
  // DG-337: the lookups the area pages make, answered from the snapshot:
  // each folder's children (every one, deleted or not, in id order, as the
  // database orders UUIDs), the folders carrying each slot, and each
  // person's Personal root(s).
  const children = new Map(),
    bySlot = new Map(),
    personalRoots = new Map();
  const add = (map, key, id) => {
    const list = map.get(key);
    if (list) list.push(id);
    else map.set(key, [id]);
  };
  for (const n of nodes.values()) {
    if (!n.ownerIds.length) n.invalid = true;
    n.ownerIds.sort();
    folderGrants.get(n.id).sort((a, b) => a.id.localeCompare(b.id));
    if (n.parentId !== null) add(children, n.parentId, n.id);
    if (n.slot !== null) add(bySlot, n.slot, n.id);
    if (n.personalOwnerId !== null) add(personalRoots, n.personalOwnerId, n.id);
  }
  for (const map of [children, bySlot, personalRoots])
    for (const list of map.values()) list.sort(byId);
  return deepFreeze({
    tenantId: tenant,
    nodes,
    ownerObjects,
    folderGrants,
    children,
    bySlot,
    personalRoots,
  });
}
function deepFreeze(v) {
  if (v instanceof Map) {
    for (const x of v.values()) deepFreeze(x);
    return Object.freeze(v);
  }
  if (v && typeof v === "object" && !Object.isFrozen(v)) {
    for (const x of Object.values(v)) deepFreeze(x);
    Object.freeze(v);
  }
  return v;
}

/**
 * The facts a load of folder `folderId` builds for its access (its ancestry
 * up to and including the first restricted folder, their grants and
 * owners, the boundary's area, the actor's subject), from a snapshot; null
 * when the snapshot cannot answer (an invalid or missing folder, a walk
 * past `limits.maxFolderDepth`).
 */
export function folderFacts(snapshot, folderId, base) {
  const { nodes, ownerObjects, folderGrants } = snapshot,
    max = base.limits.maxFolderDepth,
    folders = Object.create(null),
    grants = Object.create(null),
    subjects = Object.create(null);
  let n = nodes.get(folderId),
    boundary = null;
  for (let depth = 0; n; depth++) {
    if (n.invalid || depth >= max || folders[n.id]) return null;
    folders[n.id] = {
      id: n.id,
      tenantId: base.tenantId,
      parentId: n.parentId,
      accessMode: n.accessMode,
      ownerIds: [...n.ownerIds],
      personalOwnerId: n.personalOwnerId,
      slot: n.slot,
      deletedAt: n.deletedAt,
      deletedRootId: n.deletedRootId,
    };
    grants[n.id] = folderGrants.get(n.id).map((g) => structuredClone(g));
    for (const id of n.ownerIds)
      subjects[id] = {
        id,
        tenantId: base.tenantId,
        objectId: ownerObjects.get(id),
      };
    boundary = n;
    if (n.accessMode === "restricted" || n.parentId === null) break;
    n = nodes.get(n.parentId);
  }
  if (!boundary || !n) return null;
  const facts = {
    tenantId: base.tenantId,
    policyVersion: base.policyVersion,
    limits: base.limits,
    folders,
    grants,
    subjects,
    complete: {
      folders: true,
      grants: true,
      subjects: true,
      publicAreas: true,
      personalAreas: true,
    },
    publicAreas: Object.create(null),
    personalAreas: Object.create(null),
  };
  // The actor's own subject, as the load records it (with its evidence).
  subjects[base.actorSubject.id] = structuredClone(base.actorSubject);
  if (boundary.parentId !== null) {
    let root = boundary;
    for (let depth = 0; root.parentId !== null; depth++) {
      if (depth >= max) return null;
      root = nodes.get(root.parentId);
      if (!root) return null;
    }
    facts.publicAreas[boundary.id] = curatedRootSlot(root.slot);
    facts.personalAreas[boundary.id] = root.personalOwnerId ?? null;
  }
  if (base.administrator && touchesPublicArea(facts))
    bindAdministratorEvidence(facts, {
      action: "document.read",
      evidence: base.administrator,
    });
  return facts;
}

/**
 * Every folder's `effectiveFolderAccess` for `actor` at `now`, from a
 * snapshot: a Map of folder ID to the policy's answer, without the folders
 * the snapshot cannot answer (their loads decide).
 */
export function computeRoleMap(snapshot, base) {
  const roles = new Map();
  for (const id of snapshot.nodes.keys()) {
    const facts = folderFacts(snapshot, id, base);
    if (!facts) continue;
    roles.set(
      id,
      Object.freeze(
        effectiveFolderAccess({
          actor: base.actor,
          folderId: id,
          facts,
          now: base.now,
        }),
      ),
    );
  }
  return roles;
}

/** The most folder loads a role map tries for the actor's own subject. */
export const SUBJECT_PROBES = 3;
/**
 * The first of `ids` whose `load(id)` resolves, trying at most `attempts`
 * of them (a folder whose own load refuses, such as one with an owner of
 * another tenant, is skipped); null when none of those loads. A role map
 * needs one facts load for the actor's subject and limits; a caller that
 * gets null decides each folder with its own load, as before, so a tenant
 * of broken folders never costs a load per folder for the probe.
 */
export async function firstLoaded(ids, load, attempts = SUBJECT_PROBES) {
  let tried = 0;
  for (const id of ids) {
    if (tried >= attempts) break;
    tried++;
    try {
      return await load(id);
    } catch {
      // The next folder.
    }
  }
  return null;
}

/**
 * A bounded cache of tree snapshots by (tenant, epoch) and of role maps by
 * (tenant, epoch, the actor's session and identity evidence). A newer
 * epoch of a tenant drops every older entry of it; a lower epoch than the
 * newest seen (a restored database) drops every entry of the tenant and
 * becomes the newest. Least recently used entries go first past
 * `maxTrees` / `maxRoleMaps`.
 */
export function createRoleMapCache({
  maxTrees = 64,
  maxRoleMaps = 512,
  maxFolders = ROLE_MAP_TREE_FOLDERS,
} = {}) {
  if (
    !Number.isSafeInteger(maxFolders) ||
    maxFolders < 1 ||
    maxFolders > ROLE_MAP_TREE_FOLDERS ||
    !Number.isSafeInteger(maxTrees) ||
    maxTrees < 1 ||
    !Number.isSafeInteger(maxRoleMaps) ||
    maxRoleMaps < 1
  )
    throw Object.assign(new Error("invalid role map cache bounds"), {
      code: "invalid-input",
    });
  const latest = new Map(),
    trees = new Map(),
    roleMaps = new Map(),
    // One load per (tenant, epoch) in flight: concurrent first requests of
    // an epoch wait for the same statements (`loadTree`).
    loading = new Map(),
    treeKey = (tenantId, epoch) => `${tenantId.toLowerCase()}\u0000${epoch}`;
  function touch(map, key) {
    const v = map.get(key);
    if (v !== undefined) {
      map.delete(key);
      map.set(key, v);
    }
    return v;
  }
  function put(map, key, value, max) {
    map.delete(key);
    map.set(key, value);
    while (map.size > max) map.delete(map.keys().next().value);
  }
  // Whether entries of this epoch may be stored; drops every entry of the
  // tenant another epoch made stale. Every transaction holds policy_state
  // FOR SHARE or FOR UPDATE for its whole life and the epoch only rises
  // under FOR UPDATE (postgres.mjs), so within one process a newer epoch
  // drops the older entries, and a lower epoch than one already seen means
  // a restored or repointed database: every entry of that tenant (trees,
  // role maps, loads in flight) is dropped and the lower epoch becomes the
  // newest, so nothing cached from the abandoned history is answered when
  // the restored database climbs back to an epoch seen before
  // (scripts/tests/managed-role-map-cache.test.mjs).
  function current(tenantId, epoch) {
    const tenant = tenantId.toLowerCase(),
      known = latest.get(tenant);
    if (known === epoch) return true;
    const restored = known !== undefined && epoch < known;
    latest.set(tenant, epoch);
    for (const map of [trees, roleMaps, loading])
      for (const [key, v] of map)
        if (v.tenant === tenant && (restored || v.epoch < epoch))
          map.delete(key);
    return true;
  }
  return {
    /** The most folders a cached tree holds (`folders.accessTree`). */
    maxFolders,
    /**
     * The snapshot cached for this tenant and epoch, or undefined. A lookup
     * alone never updates the newest epoch, so restore detection relies on
     * the `storeTree`, `loadTree` or `roleMap` call that follows a miss.
     */
    tree(tenantId, epoch) {
      const e = epochOf(epoch);
      if (e === null) return undefined;
      return touch(trees, treeKey(tenantId, e))?.snapshot;
    },
    /**
     * The snapshot of this tenant and epoch: the cached one, else the one
     * `load()` returns (a snapshot, or null past the bounds, stored as
     * TREE_TOO_LARGE). Concurrent calls for the same tenant and epoch share
     * one `load()`; a failed load is not cached (the next call loads again).
     * Resolves to the snapshot, TREE_TOO_LARGE, or null for an epoch it
     * cannot key.
     */
    async loadTree(tenantId, epoch, load) {
      const e = epochOf(epoch);
      if (e === null || typeof load !== "function") return null;
      const key = treeKey(tenantId, e),
        hit = touch(trees, key);
      if (hit !== undefined && hit.epoch === e) return hit.snapshot;
      let pending = loading.get(key);
      if (!pending) {
        pending = {
          tenant: tenantId.toLowerCase(),
          epoch: e,
          promise: (async () => {
            const snapshot = (await load()) ?? TREE_TOO_LARGE;
            // A load dropped while in flight (a restored database seen
            // meanwhile, see `current`) answers its own request only.
            if (loading.get(key) === pending)
              this.storeTree(tenantId, e, snapshot);
            return snapshot;
          })(),
        };
        loading.set(key, pending);
        const settle = () => {
          if (loading.get(key) === pending) loading.delete(key);
        };
        pending.promise.then(settle, settle);
      }
      return pending.promise;
    },
    /** Stores a snapshot (or TREE_TOO_LARGE); false when not stored. */
    storeTree(tenantId, epoch, snapshot) {
      const e = epochOf(epoch);
      if (e === null || !current(tenantId, e)) return false;
      put(
        trees,
        treeKey(tenantId, e),
        { tenant: tenantId.toLowerCase(), epoch: e, snapshot },
        maxTrees,
      );
      return true;
    },
    /**
     * The role map of `base.actor` over `snapshot` (see `computeRoleMap`),
     * cached by the tenant, epoch and every piece of evidence the decision
     * reads; reused only while the session evidence holds at `base.now`.
     * Administrator evidence is never cached: a map with it is computed
     * every time.
     */
    roleMap(snapshot, epoch, base) {
      const e = epochOf(epoch),
        { actor, actorSubject, now } = base;
      const live =
        actor &&
        actorSubject &&
        typeof now === "number" &&
        Number.isFinite(now) &&
        actor.verifiedAt <= now &&
        now < actor.expiresAt;
      if (e === null || !live || base.administrator)
        return computeRoleMap(snapshot, base);
      const key = digest([
        snapshot.tenantId,
        e.toString(),
        base.policyVersion,
        base.limits,
        actor,
        actorSubject,
      ]);
      const hit = touch(roleMaps, key);
      // A copy: no caller can change what the next request is answered with.
      if (hit && hit.snapshot === snapshot) return new Map(hit.roles);
      const roles = computeRoleMap(snapshot, base);
      if (current(snapshot.tenantId, e))
        put(
          roleMaps,
          key,
          { tenant: snapshot.tenantId, epoch: e, snapshot, roles },
          maxRoleMaps,
        );
      return new Map(roles);
    },
    /** Entry counts, for tests and operations. */
    size() {
      return { trees: trees.size, roleMaps: roleMaps.size };
    },
    /** Tree loads in flight (`loadTree`), for tests. */
    loading() {
      return loading.size;
    },
  };
}
