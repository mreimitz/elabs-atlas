import {
  validCatalogSnapshotEntry,
  completeCatalogSnapshotSources,
  boundedCatalogMetadataBytes,
  catalogPinsProblem,
} from "./catalog-snapshot.mjs";
import { hashMetadata } from "./content-compatibility.mjs";
import { assetKind } from "./asset-kinds.mjs";
import { stackSite } from "./error-chain.mjs";
import { mayBelong } from "./owned-charts.mjs";
import { validateCatalogSourceDescriptor } from "./catalog-compatibility.mjs";
import {
  DESIGN_ROOT_SLOT,
  DESIGN_SECTION_SLOTS,
  PUBLIC_ROOT_SLOT,
  curatedRootSlot,
  designSlot,
} from "./area-slots.mjs";
/** Pure policy over a service-owned, transaction-bound fact snapshot. No I/O. */
export const POLICY_ACTIONS = Object.freeze([
  "health.public",
  "version.public",
  "session.read",
  "folder.list",
  "folder.read",
  "folder.create",
  "folder.manage",
  "folder.delete",
  "resource.move",
  "document.read",
  "document.create",
  "document.write",
  "table.rows.write",
  "table.download",
  "table.download.manage",
  "form.answer",
  "form.answers.read",
  "document.delete",
  "document.deleted.read",
  "document.restore",
  "document.owner.manage",
  "copy.create",
  "proposal.submit",
  "proposal.read",
  "proposal.decide",
  "publication.approve",
  "publication.read",
  "history.read",
  "history.restore",
  "asset.read",
  "asset.write",
  "export.create",
  "export.download",
  "event.subscribe",
  "audit.read",
  "recovery.reassign",
  "reference.read",
  "component.write",
  "catalog.write",
  "spec.evaluate",
  "mcp.connect",
]);
/**
 * Administration actions (owner decisions 2026-10-04, DG-72/DG-73),
 * evaluated only by `evaluateAdministration`. They are in the contract's
 * `x-authorization-actions` (for `platform-administrator` only) but stay
 * outside `POLICY_ACTIONS` and so outside Session capabilities. Each
 * requires administrator evidence bound to the actor, is denied by default,
 * and authorizes no folder, document, history or other content access.
 */
export const ADMINISTRATION_ACTIONS = Object.freeze([
  "admin.user.list",
  "admin.user.read",
  "admin.user.suspend",
  "admin.user.unsuspend",
  "admin.session.revoke",
  "admin.role.manage",
  "admin.orphan.list",
  // DG-109 step 2b: read and add the tenant's starter content (untargeted).
  "admin.starter-content.manage",
  // DG-130 (owner decision 2026-10-11): find tenant members (untargeted),
  // invite one and cancel an invitation.
  "admin.directory.search",
  "admin.user.invite",
  "admin.user.uninvite",
  // Owner decision 2026-10-11: email an invited colleague the invitation
  // from the administrator's own mailbox.
  "admin.user.invitation-email",
  // DG-217: read the platform's collaboration statistics (untargeted).
  "admin.statistics.read",
  // DG-308: the feedback filing settings, every submission and resend (untargeted).
  "admin.feedback.manage",
  // DG-312: write, test and send announcement emails to everyone (untargeted).
  "admin.announcements.manage",
  // DG-325: make a published design the tenant's default of its kind (untargeted).
  "admin.design-defaults.manage",
  // DG-382: read whether the render service is set up and reachable (untargeted).
  "admin.render-service.read",
  // DG-397 B3: list, create and cancel invitations by email address on a
  // personal sign-in deployment (untargeted).
  "admin.email-invitation.manage",
  // DG-399 D7a: read, test and save the enterprise single sign-on settings
  // after setup (untargeted).
  "admin.sign-in.manage",
  // DG-499: read and export the audit record by time range (untargeted);
  // every page read writes its own `admin.audit.read` audit row.
  "admin.audit.read",
  // DG-494: set and clear the publications featured on Home (untargeted).
  "admin.home-featured.manage",
  // DG-400 S1: list, create and revoke the SCIM provisioning tokens
  // (untargeted).
  "admin.provisioning.manage",
  // DG-615 (milestone 4): erase one person's form answers in the workspace
  // (targeted); counting them is `admin.user.read`.
  "admin.user.answers.erase",
  // DG-610: read and change the workspace's brand settings (untargeted).
  "admin.brand-settings.manage",
]);
const roles = ["reader", "contributor", "folder-owner"];
/**
 * DG-109 (owner decision 2026-10-10): the built-in grant principal "everyone
 * signed in to Atlas", `{tenantId, type:'everyone-signed-in', objectId:tenantId}`.
 * It matches every authenticated, currently eligible actor of the tenant (the
 * same session and directory evidence every action already requires), never an
 * anonymous or unauthenticated context, and carries the reader role only.
 */
export const EVERYONE_SIGNED_IN = "everyone-signed-in";
export const everyoneSignedIn = (tenantId) =>
  Object.freeze({ tenantId, type: EVERYONE_SIGNED_IN, objectId: tenantId });
const hash = /^sha256:[a-f0-9]{64}$/;
const own = (object, key) => object && Object.hasOwn(object, key);
const string = (value) => typeof value === "string" && value.length > 0;
/** A stored or proposed grant principal of this tenant, with its role. */
function grantPrincipal(ctx, principal, role) {
  return (
    !!principal &&
    principal.tenantId === ctx.facts.tenantId &&
    string(principal.objectId) &&
    roles.includes(role) &&
    (["user", "group"].includes(principal.type) ||
      (principal.type === EVERYONE_SIGNED_IN &&
        principal.objectId === ctx.facts.tenantId &&
        role === "reader"))
  );
}
const integer = (value, maximum) =>
  Number.isSafeInteger(value) && value > 0 && value <= maximum;
const time = (value) => typeof value === "number" && Number.isFinite(value);
class Denial extends Error {
  constructor(code, limit = false) {
    super(code);
    this.name = "PolicyDenial";
    this.code = code;
    this.limit = limit;
  }
}
function requireFact(condition, code = "policy-unavailable") {
  if (!condition) throw new Denial(code);
}
/**
 * One of the closure's size limits (DG-537). The decision is the
 * `policy-unavailable` of a missing fact, for every caller; only its `failure`
 * names the limit (`code: "capacity-exceeded"`, the cause of the error
 * `requireDecision` throws), for a caller that answers for many documents at
 * once (whiteboard-placements.mjs).
 */
function withinLimit(condition) {
  if (!condition) throw new Denial("policy-unavailable", true);
}
/**
 * What failed closed, for the `request-failed` log (DG-61): the error name
 * (`PolicyDenial` for a failed `requireFact`, `TypeError` for a defect), the
 * policy site and, for a size limit, its own code. Formats a stack, so only
 * `policy-unavailable` calls it.
 */
const failureOf = (error) => ({
  name: typeof error?.name === "string" ? error.name : undefined,
  site: stackSite(error, "policy.mjs", ["requireFact", "withinLimit"]),
  ...(error instanceof Denial && error.limit
    ? { code: "capacity-exceeded" }
    : {}),
});
function result(facts, code = "allow") {
  return {
    allowed: code === "allow",
    code,
    policyVersion: string(facts?.policyVersion) ? facts.policyVersion : null,
  };
}
function guarded(facts, evaluate) {
  try {
    evaluate();
    return result(facts);
  } catch (error) {
    const decision = result(
      facts,
      error instanceof Denial ? error.code : "policy-unavailable",
    );
    // Non-enumerable: decisions compare and serialize exactly as before.
    if (decision.code === "policy-unavailable")
      Object.defineProperty(decision, "failure", { value: failureOf(error) });
    return decision;
  }
}
function context(facts, actor, now, authenticate = true, requireLimits = true) {
  requireFact(facts && string(facts.tenantId) && string(facts.policyVersion));
  const limits = facts.limits;
  if (requireLimits)
    requireFact(
      limits &&
        integer(limits.maxFolderDepth, 256) &&
        integer(limits.maxClosureDepth, 128) &&
        integer(limits.maxClosureNodes, 10000) &&
        integer(limits.maxClosureBytes, 1073741824),
    );
  const ctx = {
    facts,
    actor,
    now,
    limits,
    active: new Set(),
    done: new Set(),
    members: new Set(),
    assetIds: new Set(),
    catalogMetadataDone: new Set(),
    nodes: 0,
    bytes: 0,
  };
  if (authenticate) {
    validateActor(ctx, actor);
    ctx.authenticated = true;
  }
  return ctx;
}
function collection(ctx, name) {
  requireFact(
    ctx.facts.complete?.[name] === true &&
      ctx.facts[name] &&
      typeof ctx.facts[name] === "object" &&
      !Array.isArray(ctx.facts[name]),
  );
  return ctx.facts[name];
}
function record(ctx, name, id) {
  requireFact(string(id), "invalid-scope");
  const map = collection(ctx, name);
  requireFact(own(map, id), "not-found");
  const value = map[id];
  requireFact(
    value && value.id === id && value.tenantId === ctx.facts.tenantId,
  );
  return value;
}
function directoryEvidence(ctx, subject) {
  requireFact(
    time(ctx.now) &&
      subject &&
      subject.tenantId === ctx.facts.tenantId &&
      string(subject.id) &&
      string(subject.objectId) &&
      subject.eligible === true &&
      subject.complete === true &&
      subject.revoked !== true &&
      // Stored Atlas suspension evidence (administration, schema 9).
      subject.suspended !== true &&
      Array.isArray(subject.groupIds) &&
      subject.groupIds.every(string) &&
      new Set(subject.groupIds).size === subject.groupIds.length &&
      string(subject.identityVersion) &&
      time(subject.verifiedAt) &&
      time(subject.expiresAt) &&
      subject.verifiedAt <= ctx.now &&
      ctx.now < subject.expiresAt,
    "authentication-required",
  );
}
function sessionEvidence(ctx, subject) {
  directoryEvidence(ctx, subject);
  requireFact(string(subject.sessionVersion), "authentication-required");
}
function validateActor(ctx, actor) {
  sessionEvidence(ctx, actor);
  const subject = record(ctx, "subjects", actor.id);
  sessionEvidence(ctx, subject);
  requireFact(
    actor.objectId === subject.objectId &&
      actor.sessionVersion === subject.sessionVersion &&
      actor.identityVersion === subject.identityVersion &&
      actor.verifiedAt === subject.verifiedAt &&
      actor.expiresAt === subject.expiresAt &&
      actor.groupIds.length === subject.groupIds.length &&
      actor.groupIds.every((id) => subject.groupIds.includes(id)),
    "authentication-required",
  );
}
function folderPrincipals(ctx, folderId) {
  const principals = new Map();
  // People with a co-owner grant on an ordinary (slotless) folder of the
  // walk: the only grants above reader that count inside Public (DG-134).
  const ordinaryOwners = new Set();
  // DG-320: people with a co-owner grant on the Design root or a Design
  // section of the walk, the named design owners (RS-27 concept §2.3, H7:
  // named by an administrator). The provisioning grant (`provisioned`, the
  // administrator who opened the area first) is the folder's owner of
  // record, never a design owner: opening the area names nobody.
  const designOwners = new Set();
  // DG-506: each folder of the walk with its own checked grants, nearest
  // first (`inheritedFolderGrants` reads who comes from which folder).
  const walk = [];
  const seen = new Set();
  let boundaryId;
  for (let id = folderId; id !== null;) {
    requireFact(!seen.has(id) && seen.size < ctx.limits.maxFolderDepth);
    seen.add(id);
    const folder = record(ctx, "folders", id);
    // GitHub #16: a folder in the Trash (and everything below it) is gone for
    // every action except the folder.delete decisions about a Trash entry
    // (`operation.trashRootId`: listing, reading and restoring it). Those
    // walk through any folder in the Trash above it too: a folder deleted
    // before the folder it was in stays a Trash entry of its own (its
    // restore waits for that folder, `folder-trash.mjs`); the target itself
    // must be that entry (folder.delete below).
    requireFact(folder.deletedAt == null || string(ctx.trashRoot), "not-found");
    requireFact(
      ["inherited", "restricted"].includes(folder.accessMode) &&
        (folder.parentId === null || string(folder.parentId)) &&
        Array.isArray(folder.ownerIds) &&
        folder.ownerIds.length > 0 &&
        new Set(folder.ownerIds).size === folder.ownerIds.length,
    );
    const grants = collection(ctx, "grants")[id];
    requireFact(
      Array.isArray(grants) &&
        grants.length <= ctx.limits.maxClosureNodes &&
        folder.ownerIds.length <= ctx.limits.maxClosureNodes,
    );
    const local = new Set();
    const ownerPrincipals = new Set();
    for (const ownerId of folder.ownerIds) {
      const owner = record(ctx, "subjects", ownerId);
      requireFact(string(owner.objectId));
      ownerPrincipals.add(owner.objectId);
    }
    requireFact(ownerPrincipals.size === folder.ownerIds.length);
    for (const grant of grants) {
      const principal = grant.principal;
      requireFact(grantPrincipal(ctx, principal, grant.role));
      // Only a person's own owner grant on a Design slot may carry the mark;
      // anything else is a malformed fact and fails closed.
      requireFact(
        grant.provisioned === undefined ||
          grant.provisioned === false ||
          (grant.provisioned === true &&
            principal.type === "user" &&
            designSlot(slotOf(folder))),
      );
      const key = JSON.stringify([
        principal.tenantId,
        principal.type,
        principal.objectId,
      ]);
      requireFact(!local.has(key));
      local.add(key);
      if (principal.type === "user" && grant.role === "folder-owner") {
        requireFact(ownerPrincipals.has(principal.objectId));
        if (slotOf(folder) === null) ordinaryOwners.add(principal.objectId);
        else if (designSlot(slotOf(folder)) && grant.provisioned !== true)
          designOwners.add(principal.objectId);
      }
      principals.set(key, {
        ...principal,
        role: roles[
          Math.max(
            roles.indexOf(principals.get(key)?.role),
            roles.indexOf(grant.role),
          )
        ],
      });
    }
    for (const objectId of ownerPrincipals)
      requireFact(
        grants.some(
          (grant) =>
            grant.role === "folder-owner" &&
            grant.principal.type === "user" &&
            grant.principal.objectId === objectId,
        ),
      );
    walk.push({ id, grants });
    boundaryId = id;
    if (folder.accessMode === "restricted") break;
    id = folder.parentId;
  }
  return { principals, boundaryId, ordinaryOwners, designOwners, walk };
}
function folderRole(ctx, folderId) {
  const { principals, boundaryId, ordinaryOwners, designOwners } =
    folderPrincipals(ctx, folderId);
  let rank = -1;
  for (const principal of principals.values())
    if (
      (principal.type === "user" &&
        principal.objectId === ctx.actor.objectId) ||
      (principal.type === "group" &&
        ctx.actor.groupIds.includes(principal.objectId)) ||
      // Only an actor whose session and eligibility evidence this context
      // validated; no unauthenticated context ever matches it.
      (principal.type === EVERYONE_SIGNED_IN && ctx.authenticated === true)
    )
      rank = Math.max(rank, roles.indexOf(principal.role));
  // The Public area: everyone signed in reads it through the root's grant,
  // and an administrator with bound evidence owns all of it. Anyone else
  // owns a folder there only through their own co-owner grant on an ordinary
  // folder at or above it (DG-134); grants on the root and the fixed
  // folders, group grants and contributor grants count for nothing above
  // reader, whatever they say. DG-320: in the Design area a person's
  // co-owner grant on the Design root (the whole area) or on the section the
  // folder lies in also owns it; a grant on another section is not on the
  // walk, so it owns nothing here.
  if (publicArea(ctx, boundaryId))
    rank = administratorEvidence(ctx)
      ? roles.indexOf("folder-owner")
      : ordinaryOwners.has(ctx.actor.objectId) ||
          designOwners.has(ctx.actor.objectId)
        ? roles.indexOf("folder-owner")
        : Math.min(rank, roles.indexOf("reader"));
  return { role: roles[rank] ?? null, boundaryId };
}
function access(ctx, folderId, minimum = "reader") {
  const value = folderRole(ctx, folderId);
  requireFact(roles.indexOf(value.role) >= roles.indexOf(minimum), "forbidden");
  return value;
}
/**
 * DG-301 (owner decision 2026-11-01, slice E): single-asset roles. Reader
 * opens and comments; Contributor also edits and saves versions; Co-owner
 * also renames, restores versions and changes the asset's own sharing (never
 * its owner). Moving and trashing stay with the folder's owners and the
 * document's owner.
 */
export const ASSET_ROLES = Object.freeze(["reader", "contributor", "co-owner"]);
/** A stored or proposed asset grant principal of this tenant, with its role. */
function assetGrantPrincipal(ctx, principal, role) {
  return (
    !!principal &&
    principal.tenantId === ctx.facts.tenantId &&
    string(principal.objectId) &&
    ASSET_ROLES.includes(role) &&
    (["user", "group"].includes(principal.type) ||
      (principal.type === EVERYONE_SIGNED_IN &&
        principal.objectId === ctx.facts.tenantId &&
        role === "reader"))
  );
}
/**
 * The document's own grants (`facts.assetGrants[id]`). Facts without the
 * map, or without an entry for the document, give none: an asset grant only
 * adds access, so missing grants never widen a decision. DG-574: a chart
 * that belongs to a document has no sharing of its own; its parent's counts.
 * For a table of a chart (DG-593) that is the document above the chart, or
 * the chart when it stands alone: a grant on anything between counts nothing.
 */
function assetGrantsOf(ctx, doc) {
  const map = ctx.facts.assetGrants;
  if (map === undefined || map === null) return [];
  const documentId = topmost(ctx, doc).id;
  requireFact(typeof map === "object" && !Array.isArray(map));
  const grants = own(map, documentId) ? map[documentId] : [];
  requireFact(
    Array.isArray(grants) && grants.length <= ctx.limits.maxClosureNodes,
  );
  const seen = new Set();
  for (const grant of grants) {
    requireFact(assetGrantPrincipal(ctx, grant?.principal, grant?.role));
    const key = principalKey(grant.principal);
    requireFact(!seen.has(key));
    seen.add(key);
  }
  return grants;
}
/**
 * Whether `doc` may carry grants of its own: a shared (never a private copy)
 * document outside the Public area, which holds the Catalog (planner's call
 * "Single-asset sharing is for Personal and team folders only"). The policy
 * ignores grants on any other document.
 */
function assetGrantable(ctx, doc, boundaryId) {
  return doc.visibility === "shared" && !publicArea(ctx, boundaryId);
}
/** The actor's highest own role on `doc` through its asset grants, or null. */
function assetRole(ctx, doc, boundaryId) {
  if (!assetGrantable(ctx, doc, boundaryId)) return null;
  let rank = -1;
  for (const grant of assetGrantsOf(ctx, doc)) {
    const p = grant.principal;
    if (
      (p.type === "user" && p.objectId === ctx.actor.objectId) ||
      (p.type === "group" && ctx.actor.groupIds.includes(p.objectId)) ||
      (p.type === EVERYONE_SIGNED_IN && ctx.authenticated === true)
    )
      rank = Math.max(rank, ASSET_ROLES.indexOf(grant.role));
  }
  return ASSET_ROLES[rank] ?? null;
}
/**
 * DG-301: the actor's access to one document: the union of its folder's
 * access and the document's own grants (an asset grant only adds). `role` is
 * the folder role scale (an asset Contributor or Co-owner counts as a
 * contributor, an asset Reader as a reader); `folderRole` and `assetRole`
 * keep where it came from. Denied ("forbidden") below `minimum`.
 */
function documentAccess(ctx, doc, minimum = "reader") {
  const folder = folderRole(ctx, doc.folderId);
  const asset = assetRole(ctx, doc, folder.boundaryId);
  const assetRank =
    asset === null
      ? -1
      : roles.indexOf(asset === "reader" ? "reader" : "contributor");
  const rank = Math.max(roles.indexOf(folder.role), assetRank);
  requireFact(rank >= roles.indexOf(minimum), "forbidden");
  return {
    role: roles[rank],
    boundaryId: folder.boundaryId,
    folderRole: folder.role,
    assetRole: asset,
  };
}
/**
 * DG-301: what only an asset's Co-owner adds over its Contributor (rename,
 * restore a version): allowed through the folder (contributor or owner, as
 * before) or through the asset's own co-owner grant.
 */
function requireCoOwnerChange(value) {
  requireFact(
    roles.indexOf(value.folderRole) >= roles.indexOf("contributor") ||
      value.assetRole === "co-owner",
    "forbidden",
  );
}
/** Whether a reader of `doc` reads its drafts: Personal area, or asset grant. */
function readsDrafts(ctx, value) {
  return readsPersonalDrafts(ctx, value) || value.assetRole !== null;
}
/**
 * Owner decision 2026-10-24: a reader of a folder inside someone's Personal area reads its
 * shared drafts (any revision), as a contributor does, and still changes nothing. Documents in
 * a Personal area are never published in place, so the published-only reader rule of team and
 * Public folders would show such a reader empty folders. Private copies stay their author's.
 */
function readsPersonalDrafts(ctx, value) {
  return value.role === "reader" && personalBoundary(ctx, value.boundaryId);
}
/**
 * The grants in force in a folder, as `folderRole` counts them for one actor: `principals` by key,
 * each with the role it has there. In a curated area (Public, the Catalog, Design) a grant to
 * anyone but a co-owner or a named design owner counts as reading at most. The actor, whose groups
 * and administrator evidence are known, is named with their own role; other administrators are not
 * known here. `lowered` holds the stored co-owner grants that count as reading at most.
 */
function grantsInForce(ctx, folderId) {
  const { principals, boundaryId, ordinaryOwners, designOwners } =
    folderPrincipals(ctx, folderId);
  const curated = publicArea(ctx, boundaryId),
    inForce = new Map(),
    lowered = new Map();
  const count = (principal, role) => {
    const key = principalKey(principal);
    if (roles.indexOf(role) > roles.indexOf(inForce.get(key)?.role))
      inForce.set(key, { ...principal, role });
  };
  for (const [key, principal] of principals) {
    const { type, objectId, role } = principal,
      owns =
        type === "user" &&
        (ordinaryOwners.has(objectId) || designOwners.has(objectId));
    count(principal, !curated ? role : owns ? "folder-owner" : "reader");
    if (curated && !owns && role === "folder-owner")
      lowered.set(key, principal);
  }
  count(
    {
      tenantId: ctx.facts.tenantId,
      type: "user",
      objectId: ctx.actor.objectId,
    },
    folderRole(ctx, folderId).role,
  );
  return { principals: inForce, boundaryId, curated, lowered };
}
/**
 * The principals who read other people's shared drafts of `doc` when it lies in `folderId`, by the
 * grants in force there (`grantsInForce`, `readsDrafts`): in Public, the Catalog and Design its
 * co-owners and named design owners alone; elsewhere contributors and co-owners, in a Personal
 * area its readers too, and whoever holds a grant on the document itself, unless `ownGrants` is
 * false. Unlike a single read, which then keeps the published-only rule, a missing fact about the
 * area or the document's grants denies here.
 */
function draftReaders(ctx, doc, folderId, ownGrants = true) {
  const { principals, boundaryId } = grantsInForce(ctx, folderId);
  if (record(ctx, "folders", boundaryId).parentId !== null)
    personalArea(ctx, boundaryId);
  const readers = new Set();
  for (const [key, { role }] of principals)
    if (
      roles.indexOf(role) >= roles.indexOf("contributor") ||
      readsPersonalDrafts(ctx, { role, boundaryId })
    )
      readers.add(key);
  if (ownGrants)
    for (const { principal } of ownGrantsInForce(ctx, doc, boundaryId))
      readers.add(principalKey(principal));
  return readers;
}
/**
 * The grants on `doc` itself that count inside the access boundary `boundaryId`: none in a curated
 * area. Facts that do not say what they are deny.
 */
function ownGrantsInForce(ctx, doc, boundaryId) {
  if (!assetGrantable(ctx, doc, boundaryId)) return [];
  requireFact(own(collection(ctx, "assetGrants"), topmost(ctx, doc).id));
  return assetGrantsOf(ctx, doc);
}
/**
 * Who reads or edits in a place (`at`, from `grantsInForce`), by the grants in force there: the
 * folder's, and those on `doc` itself when one is named (an own grant counts as in
 * `documentAccess`).
 */
function accessIn(ctx, at, doc = null) {
  const counted = new Map(at.principals);
  if (doc === null) return counted;
  for (const { principal, role } of ownGrantsInForce(ctx, doc, at.boundaryId)) {
    const key = principalKey(principal),
      counts = role === "reader" ? "reader" : "contributor";
    if (roles.indexOf(counts) > roles.indexOf(counted.get(key)?.role))
      counted.set(key, { ...principal, role: counts });
  }
  return counted;
}
/** Whether the walk from a folder to its access boundary is longer than the depth limit. */
function tooDeep(ctx, folderId) {
  let id = folderId;
  for (let depth = 0; depth < ctx.limits.maxFolderDepth; depth++) {
    const folder = record(ctx, "folders", id);
    if (folder.accessMode === "restricted" || folder.parentId === null)
      return false;
    id = folder.parentId;
  }
  return true;
}
export function effectiveFolderAccess({ actor, folderId, facts, now } = {}) {
  let authority, personal;
  const decision = guarded(facts, () => {
    const ctx = context(facts, actor, now);
    authority = access(ctx, folderId);
    personal = readsPersonalDrafts(ctx, authority);
  });
  // No hidden boundary ID is returned on denial.
  return {
    ...decision,
    role: decision.allowed ? authority.role : null,
    boundaryId: decision.allowed ? authority.boundaryId : null,
    personalDrafts: decision.allowed ? personal : false,
  };
}
/**
 * DG-506: who reaches `folderId` through the folders above it, from the policy walk itself
 * (`folderPrincipals`: up to and including the first restricted folder). `includeOwn` also
 * counts the folder's own grants (a document's access dialog: its folder's grants and the
 * rows its folder inherits). One row per principal, `{principal, role, throughId}`: the
 * highest role met on the walk, on a tie the nearest folder; rows ordered nearest folder
 * first. `curated` is true inside Public, the Catalog or Design, where nothing is listed
 * (`inherited: []`). A display read for someone the caller's service already authorized; it
 * decides nothing. Malformed facts fail closed (`allowed: false`, no rows).
 */
export function inheritedFolderGrants({
  facts,
  folderId,
  includeOwn = false,
} = {}) {
  let curated = false,
    inherited = [];
  const decision = guarded(facts, () => {
    const ctx = context(facts, undefined, undefined, false);
    const { walk, boundaryId } = folderPrincipals(ctx, folderId);
    curated = publicArea(ctx, boundaryId);
    if (curated) return;
    const rows = new Map();
    walk.slice(includeOwn ? 0 : 1).forEach(({ id, grants }, index) => {
      for (const { principal, role } of grants) {
        const key = principalKey(principal),
          met = rows.get(key);
        if (!met || roles.indexOf(role) > roles.indexOf(met.role))
          rows.set(key, {
            principal: {
              tenantId: principal.tenantId,
              type: principal.type,
              objectId: principal.objectId,
            },
            role,
            throughId: id,
            index,
          });
      }
    });
    inherited = [...rows.values()]
      .sort((a, b) => a.index - b.index)
      .map(({ principal, role, throughId }) => ({
        principal,
        role,
        throughId,
      }));
  });
  return {
    ...decision,
    curated: decision.allowed ? curated : false,
    inherited: decision.allowed ? inherited : [],
  };
}
/**
 * DG-506: whether `folderId` lies inside Public, the Catalog or Design (`curated`), read from
 * the same policy walk as `inheritedFolderGrants` but without listing any row, so the answer
 * holds however many grants the folders above carry. Malformed facts fail closed.
 */
export function curatedBoundary({ facts, folderId } = {}) {
  let curated = false;
  const decision = guarded(facts, () => {
    const ctx = context(facts, undefined, undefined, false);
    curated = publicArea(ctx, folderPrincipals(ctx, folderId).boundaryId);
  });
  return { ...decision, curated: decision.allowed ? curated : false };
}
/** DG-506: the General access choices of a folder's access dialog. */
export const GENERAL_ACCESS = Object.freeze(["listed", "everyone", "parent"]);
const everyoneGrant = (grant) => grant?.principal?.type === EVERYONE_SIGNED_IN;
/**
 * DG-506: a folder's General access, read from what is stored (no column of its own): the
 * Everyone signed in grant wins ("everyone"), else a restricted folder is "listed" and an
 * inherited one "parent". A document has no restricted mode: "everyone" or "parent".
 */
export function folderGeneralAccess({ accessMode, grants }) {
  if (grants.some(everyoneGrant)) return "everyone";
  return accessMode === "restricted" ? "listed" : "parent";
}
export function documentGeneralAccess(grants) {
  return grants.some(everyoneGrant) ? "everyone" : "parent";
}
/**
 * DG-506: the stored `{accessMode, grants}` a SetGrants `generalAccess` stands for, from the
 * folder's current `accessMode` and `parentId` and the sent `grants` (GrantInput shape):
 * "listed" restricted, "parent" inherited, both without the Everyone signed in grant;
 * "everyone" keeps the access mode and adds that Reader grant when absent. null for "parent"
 * on a folder with no parent. The caller decides with these exactly as if they were sent.
 */
export function applyGeneralAccess({
  generalAccess,
  accessMode,
  parentId,
  tenantId,
  grants,
}) {
  const others = grants.filter((grant) => !everyoneGrant(grant));
  switch (generalAccess) {
    case "listed":
      return { accessMode: "restricted", grants: others };
    case "parent":
      return parentId === null
        ? null
        : { accessMode: "inherited", grants: others };
    case "everyone":
      return {
        accessMode,
        grants: grants.some(everyoneGrant)
          ? grants
          : [
              ...grants,
              {
                principal: {
                  type: EVERYONE_SIGNED_IN,
                  tenantId,
                  objectId: tenantId,
                },
                role: "reader",
              },
            ],
      };
    default:
      return null;
  }
}
/**
 * DG-325 (RS-27 concept §2.3, H7): what the Design area offers the caller, for its page of
 * sections: whether they are an administrator (who sets the defaults), the sections they may
 * change (an administrator, a whole-area design owner, or a design owner named on that
 * section: `folderRole` is folder-owner there), and each section's named design owners
 * (object IDs; the provisioning owner of record is none). A display hint only: every write is
 * evaluated again.
 */
export function designAreaViewer({ actor, facts, now, sectionIds = [] } = {}) {
  let administrator = false;
  const changes = [];
  const owners = {};
  const decision = guarded(facts, () => {
    const ctx = context(facts, actor, now);
    administrator = administratorEvidence(ctx);
    for (const id of sectionIds) {
      const { designOwners } = folderPrincipals(ctx, id);
      owners[id] = [...designOwners].sort();
      if (folderRole(ctx, id).role === "folder-owner") changes.push(id);
    }
  });
  return {
    ...decision,
    administrator: decision.allowed ? administrator : false,
    changes: decision.allowed ? changes : [],
    owners: decision.allowed ? owners : {},
  };
}
/**
 * DG-301: `effectiveFolderAccess` for one document: the union of its folder's
 * access and its own grants. Same shape, plus `assetRole` (the actor's role
 * through the document's own grants, or null). `personalDrafts` is also true
 * for a reader through an asset grant: sharing one document shares its
 * current version, wherever it lies.
 */
export function effectiveDocumentAccess({
  actor,
  documentId,
  facts,
  now,
} = {}) {
  let authority, drafts;
  const decision = guarded(facts, () => {
    const ctx = context(facts, actor, now);
    authority = documentAccess(ctx, document(ctx, documentId));
    drafts = readsDrafts(ctx, authority);
  });
  return {
    ...decision,
    role: decision.allowed ? authority.role : null,
    boundaryId: decision.allowed ? authority.boundaryId : null,
    personalDrafts: decision.allowed ? drafts : false,
    assetRole: decision.allowed ? authority.assetRole : null,
    folderRole: decision.allowed ? authority.folderRole : null,
  };
}
/**
 * DG-301: who may change a document's own sharing: an owner of its folder,
 * or a Co-owner through the document's own grants. Refused with
 * `gate-closed` for a private copy and for a document in the Public area
 * (which holds the Catalog); `forbidden` for anyone else. Returns whether the
 * actor manages through the folder.
 */
function assetSharing(ctx, documentId) {
  const doc = document(ctx, documentId);
  const folder = folderRole(ctx, doc.folderId);
  const asset =
    doc.visibility === "shared" && !publicArea(ctx, folder.boundaryId)
      ? assetRole(ctx, doc, folder.boundaryId)
      : null;
  const manages = folder.role === "folder-owner";
  requireFact(
    manages ||
      asset === "co-owner" ||
      // A private copy's author learns why it cannot be shared.
      (doc.visibility === "private" && doc.authorId === ctx.actor.id),
    "forbidden",
  );
  notOwned(doc);
  requireFact(
    doc.visibility === "shared" && !publicArea(ctx, folder.boundaryId),
    "gate-closed",
  );
  return { doc, manages, boundaryId: folder.boundaryId };
}
/**
 * DG-301: inspection and mutation authority for a document's own sharing
 * (`assetSharing`). The mutation also checks the proposed grants with
 * `validateAssetGrants`.
 */
export function authorizeAssetSharing({
  actor,
  documentId,
  facts,
  now,
  grants,
} = {}) {
  let manages = false;
  const decision = guarded(facts, () => {
    const ctx = context(facts, actor, now);
    manages = assetSharing(ctx, documentId).manages;
    // A mutation's proposed grants: this tenant's people, groups and
    // Everyone signed in (Reader only), each once, roles of ASSET_ROLES.
    if (grants === undefined) return;
    requireFact(Array.isArray(grants) && grants.length <= 100, "invalid-scope");
    const seen = new Set();
    for (const grant of grants) {
      requireFact(
        assetGrantPrincipal(ctx, grant?.principal, grant?.role),
        "invalid-scope",
      );
      const key = principalKey(grant.principal);
      requireFact(!seen.has(key), "invalid-scope");
      seen.add(key);
    }
  });
  return { ...decision, manages: decision.allowed ? manages : false };
}
/**
 * DG-301: whether `principal` (a person by object ID, a group or Everyone
 * signed in, as stored) can read document `documentId` through stored grants
 * alone: the folder walk's grants (with the Public area's everyone grant) or
 * the document's own. A person's group memberships are unknown to the
 * server, so a person reached only through a group counts as not reading.
 * Drafts follow `readsDrafts`: a Reader through the folder alone, outside a
 * Personal area, reads `revisionId` (default the head) only once it is
 * published. Fail-closed: a missing fact denies the whole call.
 */
export function principalReadsDocument({
  actor,
  facts,
  now,
  documentId,
  principal,
  revisionId,
} = {}) {
  let reads = false;
  const decision = guarded(facts, () => {
    const ctx = context(facts, actor, now);
    requireFact(
      principal &&
        ["user", "group", EVERYONE_SIGNED_IN].includes(principal.type) &&
        string(principal.objectId),
      "invalid-scope",
    );
    const doc = document(ctx, documentId);
    if (doc.visibility !== "shared") return;
    const { principals, boundaryId, ordinaryOwners, designOwners } =
      folderPrincipals(ctx, doc.folderId);
    const everyone = principalKey(everyoneSignedIn(ctx.facts.tenantId));
    const asked = principalKey({ ...principal, tenantId: ctx.facts.tenantId });
    const rank = Math.max(
      roles.indexOf(principals.get(everyone)?.role),
      roles.indexOf(principals.get(asked)?.role),
    );
    // A Reader of a team folder reads published versions only; in Public,
    // as `folderRole`, only a co-owner of an ordinary folder is more (and,
    // DG-320, a named design owner of the Design root or this section).
    const authors = publicArea(ctx, boundaryId)
      ? principal.type === "user" &&
        (ordinaryOwners.has(principal.objectId) ||
          designOwners.has(principal.objectId))
      : rank > roles.indexOf("reader");
    if (
      rank >= 0 &&
      (authors ||
        personalBoundary(ctx, boundaryId) ||
        publishedFor(ctx, doc.id, revisionId ?? doc.headRevisionId) !== null)
    ) {
      reads = true;
      return;
    }
    // An asset grant of any role reads the current version (`readsDrafts`).
    if (!assetGrantable(ctx, doc, boundaryId)) return;
    reads = assetGrantsOf(ctx, doc).some((g) => {
      const key = principalKey(g.principal);
      return key === everyone || key === asked;
    });
  });
  return { ...decision, reads: decision.allowed ? reads : false };
}
/**
 * DG-203: the folder role another person (by directory object ID) holds
 * through stored grants alone, for a comment mention. The caller's own
 * session evidence is validated as for every decision. Counts the person's
 * user grants, folder ownership and the everyone-signed-in grant, with the
 * restricted boundary and the Public area rule of `folderRole`; group grants
 * do not count, because the server stores no one's group memberships but the
 * caller's. Fail-closed: any missing fact is a denial and the role is null.
 *
 * DG-204: so that a caller can tell "no access" from "access unknown",
 * `groupRole` is the highest role any group grant of the same walk gives
 * (whoever its members are; at most reader in the Public area, where group grants
 * count for nothing above reader), and `publicArea` says whether the folder
 * lies in the Public area, where an administrator owns everything.
 */
export function storedFolderRole({
  actor,
  facts,
  now,
  folderId,
  objectId,
} = {}) {
  let role = null,
    groupRole = null,
    inPublic = false;
  const decision = guarded(facts, () => {
    const ctx = context(facts, actor, now);
    requireFact(string(objectId), "invalid-scope");
    const { principals, boundaryId, ordinaryOwners, designOwners } =
      folderPrincipals(ctx, folderId);
    let rank = -1,
      groupRank = -1;
    for (const principal of principals.values())
      if (
        (principal.type === "user" && principal.objectId === objectId) ||
        principal.type === EVERYONE_SIGNED_IN
      )
        rank = Math.max(rank, roles.indexOf(principal.role));
      else if (principal.type === "group")
        groupRank = Math.max(groupRank, roles.indexOf(principal.role));
    inPublic = publicArea(ctx, boundaryId);
    if (inPublic) {
      rank =
        ordinaryOwners.has(objectId) || designOwners.has(objectId)
          ? roles.indexOf("folder-owner")
          : Math.min(rank, roles.indexOf("reader"));
      groupRank = Math.min(groupRank, roles.indexOf("reader"));
    }
    role = roles[rank] ?? null;
    groupRole = roles[groupRank] ?? null;
  });
  return {
    ...decision,
    role: decision.allowed ? role : null,
    groupRole: decision.allowed ? groupRole : null,
    publicArea: decision.allowed ? inPublic : false,
  };
}

/**
 * The authoring view of `doc` for the caller, from `effectiveFolderAccess` on its folder:
 * "author" (a private draft's author, or a contributor or folder owner of a shared one),
 * "reader" (a reader of a shared draft in a Personal area, owner decision 2026-10-24) or null
 * (no draft access; a publication may still be readable). Every authoring read uses it.
 */
export function draftAccess(access, doc, actorId) {
  if (!access?.allowed) return null;
  if (doc.visibility === "private")
    return doc.authorId === actorId ? "author" : null;
  if (["contributor", "folder-owner"].includes(access.role)) return "author";
  return access.personalDrafts === true ? "reader" : null;
}
function document(ctx, id) {
  const doc = record(ctx, "documents", id);
  requireFact(doc.deletedAt === null, "not-found");
  requireFact(
    ["shared", "private"].includes(doc.visibility) &&
      string(doc.ownerId) &&
      string(doc.authorId) &&
      string(doc.folderId) &&
      string(doc.headRevisionId) &&
      own(doc, "lineage") &&
      own(doc, "publicationId"),
  );
  if (parentOf(doc) !== null) ownedAsParent(ctx, doc);
  return doc;
}
/** DG-574: the document a chart belongs to, or null for every other document. */
function parentOf(doc) {
  return doc.parentDocumentId ?? null;
}
/**
 * DG-574: an owned chart is decided as its parent. Its place, visibility and
 * owner are the parent's (the database keeps them equal), so every folder
 * rule already answers alike; what is left, the document's own sharing, is
 * read from the parent (`assetGrantsOf`). A parent that is missing, in the
 * Trash, of a kind that owns no charts or owned itself, and a chart that
 * disagrees with its parent, deny. DG-593: one chain is longer, a table of a
 * chart that belongs to a document. Both of its steps are held to the same
 * rule, and nothing is above that document.
 */
function ownedAsParent(ctx, doc) {
  const parent = record(ctx, "documents", parentOf(doc));
  if (isChartTable(ctx, doc) && parentOf(parent) !== null) {
    requireFact(parentOf(topmost(ctx, doc)) === null);
    agreesWithParent(ctx, parent);
  } else requireFact(parentOf(parent) === null);
  agreesWithParent(ctx, doc);
}
function agreesWithParent(ctx, doc) {
  const parent = record(ctx, "documents", parentOf(doc));
  requireFact(parent.deletedAt === null, "not-found");
  requireFact(
    mayBelong(parent.kind, doc.kind) &&
      parent.folderId === doc.folderId &&
      parent.visibility === doc.visibility &&
      parent.ownerId === doc.ownerId &&
      (doc.visibility === "shared" || parent.authorId === doc.authorId),
  );
}
/** DG-593: whether `doc` is a table that belongs to a chart. */
function isChartTable(ctx, doc) {
  return (
    doc.kind === "table" &&
    parentOf(doc) !== null &&
    record(ctx, "documents", parentOf(doc)).kind === "chart"
  );
}
/** The document that decides for `doc`: itself, its parent, or its chart's parent. */
function topmost(ctx, doc) {
  if (parentOf(doc) === null) return doc;
  const parent = record(ctx, "documents", parentOf(doc));
  return isChartTable(ctx, doc) && parentOf(parent) !== null
    ? record(ctx, "documents", parentOf(parent))
    : parent;
}
/**
 * DG-574: what is done to a document as a whole (trash, restore, move, owner,
 * sharing, copy, proposal) is done to an owned chart only through its parent.
 * Asked after the caller's authority, so nobody else learns that the chart
 * is owned. `withParent` is trusted service evidence: the command acts on the
 * parent in the same transaction. The one exception (DG-587): a table of a
 * workbook or document goes to the Trash and comes back by itself while its
 * parent is live. The table of a chart does not (DG-593): the chart would lose
 * its data.
 */
function notOwned(doc, operation) {
  requireFact(
    parentOf(doc) === null || operation?.withParent === true,
    "owned-by-parent",
  );
}
function revision(ctx, documentId, revisionId) {
  const doc = document(ctx, documentId);
  const rev = record(ctx, "revisions", revisionId);
  requireFact(
    rev.documentId === documentId &&
      hash.test(rev.contentHash) &&
      Number.isSafeInteger(rev.byteLength) &&
      rev.byteLength >= 0 &&
      rev.closureComplete === true &&
      Array.isArray(rev.dependencies) &&
      Array.isArray(rev.assetIds) &&
      own(rev, "lineage") &&
      own(rev, "reviewBasePublicationId"),
  );
  requireFact(JSON.stringify(rev.lineage) === JSON.stringify(doc.lineage));
  return { doc, rev };
}
const PROPOSAL_STATUSES = Object.freeze([
  "submitted",
  "changes-requested",
  "rejected",
  "withdrawn",
  "approved",
]);
function proposal(ctx, id, current = false, operation = {}) {
  const p = record(ctx, "proposals", id);
  if (p.targetDocumentId === null) return folderProposal(ctx, p, current);
  const target = document(ctx, p.targetDocumentId);
  const { doc, rev } = revision(
    ctx,
    p.submittedDocumentId,
    p.submittedRevisionId,
  );
  requireFact(
    target.visibility === "shared" &&
      string(p.authorId) &&
      PROPOSAL_STATUSES.includes(p.status) &&
      own(p, "expectedPublicationId"),
  );
  requireFact(
    rev.reviewBasePublicationId === p.expectedPublicationId,
    "invalid-scope",
  );
  requireFact(
    doc.visibility === "private"
      ? doc.authorId === p.authorId &&
          doc.lineage?.sourceDocumentId === target.id
      : reviewedAgainst(doc, target) && rev.actorId === p.authorId,
    "invalid-scope",
  );
  if (p.expectedPublicationId !== null)
    requireFact(
      publication(ctx, p.expectedPublicationId).target.id === target.id,
      "invalid-scope",
    );
  // DG-574: an owned chart is reviewed as a part of its parent, which is held
  // to its own base. The chart revision the parent pins may have been saved
  // before the chart's current publication was made.
  const withParent = operation.withParent === true && parentOf(target) !== null;
  if (current && !withParent)
    requireFact(p.expectedPublicationId === target.publicationId, "stale-base");
  return { p, target, doc, rev };
}
// A shared document is reviewed against itself or, once a folder proposal
// published it as a new document (DG-128), against that document.
function reviewedAgainst(doc, target) {
  return doc.id === target.id || (doc.publishedAs ?? null) === target.id;
}
/**
 * A proposal into a folder (DG-128): a shared document of its author, with
 * no copy origin, proposed as a new document of the target folder. Until
 * approval the target is the folder itself (no document, no owner, no
 * publication); once approved, it is the document the approval created. A
 * target folder deleted (or in the Trash) since submission is `missing`: only its author may
 * still read or withdraw the proposal. `current` (submission and approval)
 * needs the folder present and the document not yet published elsewhere.
 */
function folderProposal(ctx, p, current) {
  requireFact(
    string(p.targetFolderId) &&
      string(p.authorId) &&
      PROPOSAL_STATUSES.includes(p.status) &&
      p.expectedPublicationId === null &&
      own(p, "createdDocumentId") &&
      (p.createdDocumentId === null) === (p.status !== "approved"),
  );
  const { doc, rev } = revision(
    ctx,
    p.submittedDocumentId,
    p.submittedRevisionId,
  );
  requireFact(
    doc.visibility === "shared" &&
      doc.lineage === null &&
      rev.actorId === p.authorId &&
      rev.reviewTargetId === doc.id,
    "invalid-scope",
  );
  if (p.status === "approved") {
    const target = document(ctx, p.createdDocumentId);
    requireFact(
      target.visibility === "shared" &&
        target.kind === doc.kind &&
        (assetKind(doc.kind)?.catalog !== true ||
          JSON.stringify(validateCatalogSourceDescriptor(doc.catalogSource)) ===
            JSON.stringify(
              validateCatalogSourceDescriptor(target.catalogSource),
            )) &&
        (doc.publishedAs ?? null) === target.id,
      "invalid-scope",
    );
    return { p, target, doc, rev };
  }
  const target = {
    id: null,
    folderId: p.targetFolderId,
    ownerId: null,
    kind: doc.kind,
    publicationId: null,
    // GitHub #16: a target folder in the Trash (every folder of a Trash entry
    // carries `deletedAt`) is gone for the proposal as a deleted one was.
    missing:
      !own(collection(ctx, "folders"), p.targetFolderId) ||
      collection(ctx, "folders")[p.targetFolderId]?.deletedAt != null,
  };
  if (current)
    requireFact(
      !target.missing && (doc.publishedAs ?? null) === null,
      "stale-base",
    );
  return { p, target, doc, rev };
}
function publication(ctx, id) {
  const pub = record(ctx, "publications", id);
  const target = document(ctx, pub.documentId);
  const { doc, rev } = revision(ctx, pub.revisionDocumentId, pub.revisionId);
  const p = record(ctx, "proposals", pub.proposalId);
  if (p.targetDocumentId === null) {
    // A folder proposal's publication (DG-128): number 1 of the document
    // its approval created, from that document's own revision 1. It needs
    // nothing of the submitted document, which may since be in the trash.
    requireFact(
      target.visibility === "shared" &&
        rev.valid === true &&
        p.status === "approved" &&
        p.createdDocumentId === target.id &&
        p.createdRevisionId === rev.id &&
        doc.id === target.id &&
        p.authorId === pub.authorId &&
        rev.actorId === pub.authorId &&
        p.expectedPublicationId === null &&
        rev.reviewBasePublicationId === null,
      "invalid-scope",
    );
    return { pub, target, doc, rev };
  }
  // DG-181 (decision 4): an approval may publish a revision of the target
  // it appended (the submitted bytes with `ws/` references switched to the
  // Public copies a folder publication made) instead of the submitted one.
  const approved = p.approvedRevisionId ?? null;
  requireFact(
    target.visibility === "shared" &&
      rev.valid === true &&
      p.targetDocumentId === target.id &&
      (approved === null
        ? p.submittedDocumentId === doc.id && p.submittedRevisionId === rev.id
        : doc.id === target.id &&
          rev.id === approved &&
          rev.reviewTargetId === target.id) &&
      p.authorId === pub.authorId &&
      rev.actorId === pub.authorId &&
      p.status === "approved",
    "invalid-scope",
  );
  if (
    assetKind(doc.kind)?.catalog === true ||
    assetKind(target.kind)?.catalog === true
  )
    requireFact(
      doc.kind === target.kind &&
        JSON.stringify(validateCatalogSourceDescriptor(doc.catalogSource)) ===
          JSON.stringify(validateCatalogSourceDescriptor(target.catalogSource)),
      "invalid-scope",
    );
  requireFact(
    doc.visibility === "shared"
      ? reviewedAgainst(doc, target)
      : doc.authorId === p.authorId &&
          doc.lineage?.sourceDocumentId === target.id,
    "invalid-scope",
  );
  requireFact(
    own(p, "expectedPublicationId") &&
      rev.reviewBasePublicationId === p.expectedPublicationId &&
      p.expectedPublicationId !== pub.id,
    "invalid-scope",
  );
  if (p.expectedPublicationId !== null)
    requireFact(
      (p.expectedPublicationDocumentId ??
        record(ctx, "publications", p.expectedPublicationId).documentId) ===
        target.id,
      "invalid-scope",
    );
  return { pub, target, doc, rev };
}
function publishedFor(ctx, documentId, revisionId) {
  const publications = collection(ctx, "publications");
  requireFact(Object.keys(publications).length <= ctx.limits.maxClosureNodes);
  for (const pub of Object.values(publications))
    if (
      pub.documentId === documentId &&
      pub.revisionId === revisionId &&
      pub.revisionDocumentId === documentId
    )
      return publication(ctx, pub.id);
  return null;
}
/** Whether a folder's access boundary is the Design root (DG-320). */
function inDesignArea(ctx, folderId) {
  const { boundaryId } = folderRole(ctx, folderId);
  return slotOf(record(ctx, "folders", boundaryId)) === DESIGN_ROOT_SLOT;
}
/**
 * DG-611: whether a folder may hold a design system in a folder: a Personal or team folder, so
 * neither the Design area nor the Public area (both curated roots, `publicArea`).
 */
function folderDesignSystemFolder(ctx, folderId) {
  const { boundaryId } = folderRole(ctx, folderId);
  return !publicArea(ctx, boundaryId);
}
/**
 * DG-611: whether the actor may edit folder `folderId` (a contributor or a folder owner there):
 * the test the folder design system rule of `reviewer` makes of each folder, and the one
 * `folderSystemMember` makes of each member such a system publishes in place.
 */
function editsFolder(ctx, folderId) {
  return (
    roles.indexOf(folderRole(ctx, folderId).role) >=
    roles.indexOf("contributor")
  );
}
/**
 * DG-611 (owner decision 2026-12-19; lead decision 2026-12-20, review fix round 1): a member a
 * design system in a folder publishes in place, over the review core's internal proposal of the
 * member to itself. The package itself was approved under `reviewer`'s folder rule in the same
 * transaction; each member is approved when it is a design (never a package) proposed to itself
 * in a Personal or team folder that the actor may edit. Its owner of record and the folder's
 * owner rule (`reviewer`'s last lines) play no part: the folder's editors publish the system.
 */
function folderSystemMember(ctx, target, doc) {
  return (
    target.kind !== "design-package" &&
    target.id === doc.id &&
    folderDesignSystemFolder(ctx, target.folderId) &&
    editsFolder(ctx, target.folderId)
  );
}
/**
 * The folder's owners and the document's assigned owner review a proposal. In the Design area
 * the named design owners alone do (owner decision H7, DG-326): the owner of record of a seeded
 * or formerly owned design holds no review right through that.
 *
 * DG-547 (owner decision 2026-12-06): a theme package is reviewed by an administrator or a
 * person who may approve every member the proposal changes, so by whoever owns the folder of
 * each of them (`memberFolderIds`, the submit's member snapshot). A proposal that changes no
 * member (its label only) is reviewed where the package lies, as any design. A proposal whose
 * member folders are not in the facts is reviewed by nobody.
 *
 * DG-611 (owner decision 2026-12-19, RS-50 asset and scope, line 31): a design system in a folder
 * publishes its versions without review. When the package and every member it changes lie in
 * Personal or team folders (none in the Design area or the Public area), whoever may edit each
 * of those folders (contributor or folder owner) approves the package, their own proposal too;
 * for the package's own folder its owner of record is enough. That is the package alone: each
 * member the version changes is then approved under `folderSystemMember`, which needs edit
 * rights on the member's folder even when it is the package's folder (lead decision 2026-12-20,
 * review round 2). So an owner of record who may only read the folder publishes only a version
 * that changes no member. An official package, and any package with a member in the Design or
 * Public area, keeps the rule above exactly.
 */
function reviewer(ctx, target, p) {
  const value = access(ctx, target.folderId);
  if (target.kind === "design-package") {
    const folderIds = p?.memberFolderIds;
    if (!Array.isArray(folderIds)) return false;
    const all = [target.folderId, ...folderIds];
    if (all.every((id) => folderDesignSystemFolder(ctx, id)))
      return all.every(
        (id) =>
          editsFolder(ctx, id) ||
          (id === target.folderId && target.ownerId === ctx.actor.id),
      );
    return (folderIds.length ? folderIds : [target.folderId]).every(
      (id) =>
        inDesignArea(ctx, id) && folderRole(ctx, id).role === "folder-owner",
    );
  }
  if (value.role === "folder-owner") return true;
  return target.ownerId === ctx.actor.id && !inDesignArea(ctx, target.folderId);
}
/**
 * A new draft of a design (DG-326): only of a design in the Design area, and only by whoever may
 * change its section (an administrator, a whole-area design owner, that section's design owner).
 * Anyone else copies the design to their Personal area and proposes from there.
 */
function requireDesignDraft(ctx, folderId) {
  requireFact(inDesignArea(ctx, folderId), "forbidden");
  access(ctx, folderId, "folder-owner");
}
/** `requireDesignDraft` before any write: the service asks before it provisions anything. */
export function designDraftDecision({ actor, folderId, facts, now } = {}) {
  return guarded(facts, () => {
    requireDesignDraft(context(facts, actor, now), folderId);
  });
}
function sourceScope(ctx, value, expectedKind) {
  const { doc, rev } = revision(ctx, value.documentId, value.revisionId);
  requireFact(
    hash.test(value.contentHash) && value.contentHash === rev.contentHash,
  );
  // The registry names the source kind each document kind is pinned as
  // (`dependencySource`); a kind that is never pinned (null) never matches.
  requireFact(
    (expectedKind === "catalog" || expectedKind === "diagram") &&
      assetKind(doc.kind)?.dependencySource === expectedKind,
  );
  const authority = value.authority ?? { type: "direct" };
  if (authority.type === "direct") {
    requireFact(Object.keys(authority).length === 1, "invalid-scope");
    return { kind: "direct", id: null };
  }
  requireFact(
    authority.type === "publication" && Object.keys(authority).length === 3,
    "invalid-scope",
  );
  const source = publication(ctx, authority.publicationId);
  requireFact(
    source.target.id === authority.targetDocumentId &&
      source.doc.id === doc.id &&
      source.rev.id === rev.id &&
      source.target.kind === doc.kind,
    "invalid-scope",
  );
  return {
    kind: "publication",
    id: source.pub.id,
    targetFolderId: source.target.folderId,
  };
}
function catalogSnapshot(ctx, snapshot, registration) {
  requireFact(
    snapshot &&
      validCatalogSnapshotEntry(snapshot.catalogEntry) &&
      string(snapshot.reference) &&
      snapshot.reference === `catalog/${snapshot.catalogEntry?.name}` &&
      hash.test(snapshot.metadataHash) &&
      snapshot.metadataHash ===
        `sha256:${hashMetadata(snapshot.catalogEntry)}` &&
      snapshot.adapterVersion === "atlas-catalog-v1" &&
      hash.test(snapshot.iconIndexHash) &&
      Array.isArray(snapshot.requestedReferences) &&
      snapshot.requestedReferences.every(string) &&
      Array.isArray(snapshot.sources) &&
      snapshot.sources.length <= 64 &&
      ["builtin", "managed-catalog"].includes(snapshot.provenance) &&
      (snapshot.provenance === "builtin") === (snapshot.sources.length === 0),
  );
  requireFact(
    completeCatalogSnapshotSources(
      snapshot.catalogEntry,
      snapshot.sources,
      registration,
    ),
  );
  if (snapshot.provenance === "builtin") {
    requireFact(registration.get(JSON.stringify(["hierarchy", null])) === null);
    const vendors = new Set(
      [
        snapshot.catalogEntry.name.split("/")[0],
        snapshot.catalogEntry.icon?.split("/")[0],
      ].filter((value) => value && value !== "lucide"),
    );
    for (const vendor of vendors)
      for (const role of ["vendor", "parts"])
        requireFact(registration.get(JSON.stringify([role, vendor])) === null);
  }
  return snapshot.sources.map((source) => {
    const descriptor = validateCatalogSourceDescriptor({
      format: snapshot.adapterVersion,
      role: source.role,
      vendor: source.vendor,
    });
    const scope = sourceScope(ctx, source, "catalog");
    const { doc } = revision(ctx, source.documentId, source.revisionId);
    requireFact(
      JSON.stringify(validateCatalogSourceDescriptor(doc.catalogSource)) ===
        JSON.stringify(descriptor),
    );
    const targetId =
      source.authority?.type === "publication"
        ? source.authority.targetDocumentId
        : source.documentId;
    const slot = JSON.stringify([source.role, source.vendor]);
    requireFact(registration.get(slot) === targetId);
    return { source, scope };
  });
}
function pin(ctx, value) {
  // DG-137 (D9): a `doc` pin is only ever a document's followed reference
  // (`followedPin`), never closure: one reaching here fails closed.
  requireFact(
    value &&
      ["diagram", "catalog"].includes(value.kind) &&
      string(value.reference) &&
      hash.test(value.contentHash),
  );
  // Legacy one-document metadata pins do not establish complete governed closure.
  requireFact(
    value.kind === "diagram" && value.hashMeaning === "yaml-bytes",
    "dependency-denied",
  );
  return sourceScope(ctx, value, "diagram");
}
/**
 * DG-137 (D9): a pin of a kind whose pins are followed references (a
 * document, `references: "follow"`; DG-145 adds the `image` pin of a Markdown
 * image naming an Image asset, DG-261 the `project` pin of a ::project) is
 * not closure. Its target is checked for
 * each reader when the reference is resolved, so here only the stored pin's
 * own shape is checked: its target is never loaded, read or proved, and an
 * unreadable, trashed or unknown part never decides this traversal.
 */
function followedPin(value) {
  requireFact(
    value &&
      [
        "diagram",
        "doc",
        "image",
        "project",
        "story",
        "product",
        // DG-554: a document's ::chart-asset (migration 134).
        "chart",
        // DG-539: a story's whiteboard scene (migration 141).
        "whiteboard",
      ].includes(value.kind) &&
      string(value.reference) &&
      string(value.documentId) &&
      string(value.revisionId) &&
      hash.test(value.contentHash) &&
      value.hashMeaning === "yaml-bytes",
  );
  const authority = value.authority ?? { type: "direct" };
  requireFact(
    authority.type === "direct"
      ? Object.keys(authority).length === 1
      : authority.type === "publication" &&
          Object.keys(authority).length === 3 &&
          string(authority.publicationId) &&
          string(authority.targetDocumentId),
    "invalid-scope",
  );
}
/**
 * DG-301: in a partial render read (`ctx.partial`, operation `partial: true`)
 * a part (a component or embedded diagram pin, or a catalog entry's sources)
 * the reader cannot read is recorded in `ctx.unavailable` instead of failing
 * the whole read. Only an access denial (`forbidden`, `not-found`,
 * `dependency-denied`) is caught; a missing or inconsistent fact
 * (`policy-unavailable`) and every other code still fail closed, and an
 * audience proof never degrades. The traversal state of the failed part is
 * restored, so a later visit decides afresh.
 */
const PARTIAL_DENIALS = new Set([
  "forbidden",
  "not-found",
  "dependency-denied",
]);
function partially(ctx, audience, part, visit) {
  if (ctx.partial !== true || audience) return visit();
  const saved = {};
  for (const name of ["active", "done", "members", "assetIds"])
    saved[name] = new Set(ctx[name]);
  try {
    visit();
  } catch (error) {
    if (!(error instanceof Denial) || !PARTIAL_DENIALS.has(error.code))
      throw error;
    // Byte and node counts stay spent: the budget only ever tightens.
    Object.assign(ctx, saved);
    if (part.kind === "component")
      ctx.unavailable.push({
        kind: "component",
        reference: part.dependency.reference,
        documentId: part.dependency.documentId,
        revisionId: part.dependency.revisionId,
      });
    else
      ctx.unavailable.push({
        kind: "catalog",
        reference: part.snapshot.reference,
      });
  }
}
/**
 * DG-301 (owner decision 2026-11-01): a person who may edit a diagram saves,
 * renames, restores and shares it even when one of its pinned parts is not
 * theirs to read. The part's own check is skipped as in a partial read, but
 * nothing of it is reported: the decision carries no part data, and the part
 * stays pinned, unchanged, in what they save.
 */
function ownContent(ctx, visit) {
  if (ctx.partial === true) return visit();
  const unavailable = ctx.unavailable;
  ctx.partial = true;
  ctx.unavailable = [];
  try {
    return visit();
  } finally {
    ctx.partial = false;
    ctx.unavailable = unavailable;
  }
}
/**
 * DG-573: the facts' proof that a copy's source ends in a run of releases of
 * one document (`facts.sourceRuns`), or null. It counts only for a kind whose
 * revisions name nothing else, and only for exactly the source it was read for.
 */
function releaseRun(ctx, doc, lineage) {
  const runs = ctx.facts.sourceRuns;
  if (!runs || !own(runs, lineage.sourcePublicationId)) return null;
  const run = runs[lineage.sourcePublicationId];
  requireFact(
    assetKind(doc.kind)?.references === "none" &&
      run.documentId === lineage.sourceDocumentId &&
      run.revisionId === lineage.sourceRevisionId &&
      string(run.publicationId),
    "dependency-denied",
  );
  return run;
}
function traverse(
  ctx,
  documentId,
  revisionId,
  scope = { kind: "direct", id: null },
  depth = 0,
  audience = null,
) {
  withinLimit(depth <= ctx.limits.maxClosureDepth);
  const key = JSON.stringify([documentId, revisionId, scope.kind, scope.id]);
  requireFact(!ctx.active.has(key), "dependency-denied");
  if (ctx.done.has(key)) return;
  withinLimit(++ctx.nodes <= ctx.limits.maxClosureNodes);
  const { doc, rev } = revision(ctx, documentId, revisionId);
  withinLimit(
    rev.dependencies.length <= ctx.limits.maxClosureNodes &&
      rev.assetIds.length <= ctx.limits.maxClosureNodes,
  );
  ctx.bytes += rev.byteLength;
  withinLimit(ctx.bytes <= ctx.limits.maxClosureBytes);
  ctx.active.add(key);
  if (audience) {
    const actual = folderPrincipals(
      ctx,
      scope.targetFolderId ?? doc.folderId,
    ).principals;
    // A source every signed-in person reads contains every audience: each
    // reader of the target is an authenticated, eligible actor of the tenant.
    requireFact(
      actual.has(principalKey(everyoneSignedIn(ctx.facts.tenantId))) ||
        [...audience.keys()].every((principal) => actual.has(principal)),
      "audience-unproven",
    );
    if (scope.kind === "direct")
      requireFact(
        doc.visibility === "shared" &&
          publishedFor(ctx, doc.id, rev.id) !== null,
        "audience-unproven",
      );
  } else if (scope.kind !== "direct") {
    access(ctx, scope.targetFolderId);
  } else {
    const value = documentAccess(ctx, doc);
    if (doc.visibility === "private")
      requireFact(doc.authorId === ctx.actor.id, "forbidden");
    else if (value.role === "reader" && !readsDrafts(ctx, value))
      requireFact(publishedFor(ctx, doc.id, rev.id) !== null, "forbidden");
  }
  ctx.members.add(JSON.stringify([documentId, revisionId]));
  if (doc.lineage !== null) {
    const lineage = doc.lineage;
    // DG-573: the releases of one design are each a copy of the release
    // before it. The facts prove that the releases between this source and the
    // design's first one ask for nothing but the design itself
    // (`publications.sourceRun`), so the walk goes on at the first: the design
    // is authorized there, and every source of another document is reached
    // from there as it would be release by release.
    const run = releaseRun(ctx, doc, lineage);
    const source = publication(
      ctx,
      run?.publicationId ?? lineage.sourcePublicationId,
    );
    requireFact(
      source.target.id === lineage.sourceDocumentId &&
        (run !== null || source.rev.id === lineage.sourceRevisionId),
      "dependency-denied",
    );
    traverse(
      ctx,
      source.doc.id,
      source.rev.id,
      {
        kind: "publication",
        id: source.pub.id,
        targetFolderId: source.target.folderId,
      },
      depth + 1,
      audience,
    );
  }
  requireFact(new Set(rev.assetIds).size === rev.assetIds.length);
  const references = new Set();
  const follows = assetKind(doc.kind)?.references === "follow";
  for (const dependency of rev.dependencies) {
    requireFact(!references.has(dependency.reference));
    references.add(dependency.reference);
    if (follows) {
      followedPin(dependency);
      continue;
    }
    partially(ctx, audience, { kind: "component", dependency }, () => {
      const dependencyScope = pin(ctx, dependency);
      traverse(
        ctx,
        dependency.documentId,
        dependency.revisionId,
        dependencyScope,
        depth + 1,
        audience,
      );
    });
  }
  if (rev.manifestVersion === 2) {
    requireFact(
      Array.isArray(rev.catalogSnapshots) &&
        rev.catalogSnapshots.length <= 1024 &&
        rev.registrationSnapshot?.version === 1 &&
        rev.registrationSnapshot.complete === true &&
        string(rev.registrationSnapshot.generation) &&
        Array.isArray(rev.registrationSnapshot.slots) &&
        rev.registrationSnapshot.slots.length <= 192,
    );
    const metadataKey = JSON.stringify([documentId, revisionId]);
    if (!ctx.catalogMetadataDone.has(metadataKey)) {
      for (const snapshot of rev.catalogSnapshots) {
        const bytes = boundedCatalogMetadataBytes(
          snapshot,
          ctx.limits.maxClosureBytes - ctx.bytes,
        );
        // Null is past what is left, or malformed: only the first is a limit.
        if (bytes === null)
          withinLimit(
            boundedCatalogMetadataBytes(snapshot, Number.MAX_SAFE_INTEGER) ===
              null,
          );
        requireFact(bytes !== null);
        ctx.bytes += bytes;
      }
      ctx.catalogMetadataDone.add(metadataKey);
    }
    const registration = new Map();
    for (const slot of rev.registrationSnapshot.slots) {
      const descriptor = validateCatalogSourceDescriptor(slot.descriptor);
      const key = JSON.stringify([descriptor.role, descriptor.vendor]);
      requireFact(
        !registration.has(key) &&
          (slot.documentId === null || string(slot.documentId)),
      );
      registration.set(key, slot.documentId);
    }
    // DG-280: source pins belong to each entry (catalogPinsProblem); every pin is still
    // authorized and traversed on its own below.
    requireFact(!catalogPinsProblem(rev.catalogSnapshots));
    for (const snapshot of rev.catalogSnapshots) {
      requireFact(!references.has(snapshot.reference));
      references.add(snapshot.reference);
      // Per-entry registry hashes are checked by catalogSnapshot; historical pins need not
      // share the registry of entries added by a later authoring revision.
      partially(ctx, audience, { kind: "catalog", snapshot }, () => {
        for (const { source, scope: sourceScope } of catalogSnapshot(
          ctx,
          snapshot,
          registration,
        ))
          traverse(
            ctx,
            source.documentId,
            source.revisionId,
            sourceScope,
            depth + 1,
            audience,
          );
      });
    }
  } else
    requireFact(
      (rev.manifestVersion === undefined || rev.manifestVersion === 1) &&
        (rev.catalogSnapshots === undefined ||
          rev.catalogSnapshots.length === 0),
    );
  // DG-536: a whiteboard's pictures have a limit of their own, per revision.
  const ownBytes = assetKind(doc.kind)?.ownedMediaBytes ?? null;
  let pictureBytes = 0;
  for (const id of rev.assetIds) {
    const asset = record(ctx, "assets", id);
    requireFact(
      asset.status === "validated" &&
        hash.test(asset.contentHash) &&
        Number.isSafeInteger(asset.byteLength) &&
        asset.byteLength >= 0 &&
        Array.isArray(asset.owners) &&
        asset.owners.some(
          (owner) => owner.documentId === doc.id && owner.revisionId === rev.id,
        ),
    );
    if (ownBytes !== null) {
      pictureBytes += asset.byteLength;
      withinLimit(pictureBytes <= ownBytes);
      ctx.assetIds.add(id);
      continue;
    }
    // Each distinct image counts once per decision: a copy's revision and
    // its source publication's revision link the same images (DG-139).
    if (!ctx.assetIds.has(id)) ctx.bytes += asset.byteLength;
    ctx.assetIds.add(id);
    withinLimit(ctx.bytes <= ctx.limits.maxClosureBytes);
  }
  ctx.active.delete(key);
  ctx.done.add(key);
}
/**
 * DG-590: a form's text names its table and the columns behind its questions,
 * in every version and draft. Whoever only reads the form (to answer it) is
 * therefore refused its text, and everything a read of it would answer: it is
 * for its author, its owner and whoever may change it. A list, a search and
 * the document's own card answer a title and a place, never text: they say so
 * with `operation.identityOnly`, and only `document.read` and
 * `publication.read` take it. A caller that does not say so is refused, so a
 * new way to read a document cannot give a form's text away. A reviewer reads
 * it with the proposal (`proposal-snapshot`), which does not come here.
 * Every other kind passes.
 */
function formText(ctx, documentId, operation) {
  const doc = document(ctx, documentId);
  if (doc.kind !== "form" || operation.identityOnly === true) return;
  if (doc.visibility === "private") {
    requireFact(doc.authorId === ctx.actor.id, "forbidden");
    return;
  }
  const value = documentAccess(ctx, doc, "reader");
  requireFact(
    roles.indexOf(value.role) >= roles.indexOf("contributor") ||
      doc.ownerId === ctx.actor.id,
    "forbidden",
  );
}
function readScope(ctx, resource, operation = {}) {
  requireFact(
    resource?.kind === "document" &&
      string(resource.id) &&
      string(resource.revisionId),
    "invalid-scope",
  );
  const view = operation.view ?? "direct";
  if (view === "direct") {
    traverse(ctx, resource.id, resource.revisionId);
    formText(ctx, resource.id, operation);
    return;
  }
  if (view === "publication") {
    const { pub, target, doc, rev } = publication(ctx, operation.publicationId);
    formText(ctx, target.id, operation);
    requireFact(
      resource.id === doc.id && resource.revisionId === rev.id,
      "invalid-scope",
    );
    traverse(ctx, doc.id, rev.id, {
      kind: "publication",
      id: pub.id,
      targetFolderId: target.folderId,
    });
    return;
  }
  requireFact(view === "proposal-snapshot", "invalid-scope");
  const { p, target, doc, rev } = proposal(ctx, operation.proposalId);
  requireFact(
    p.authorId === ctx.actor.id || reviewer(ctx, target, p),
    "forbidden",
  );
  access(ctx, target.folderId);
  // Only submitted snapshot or the exact immutable pinned comparison base.
  if (resource.id === doc.id && resource.revisionId === rev.id)
    traverse(ctx, doc.id, rev.id, {
      kind: "proposal",
      id: p.id,
      targetFolderId: target.folderId,
    });
  else {
    requireFact(p.expectedPublicationId !== null, "invalid-scope");
    const base = publication(ctx, p.expectedPublicationId);
    requireFact(
      base.doc.id === resource.id && base.rev.id === resource.revisionId,
      "invalid-scope",
    );
    traverse(ctx, base.doc.id, base.rev.id, {
      kind: "publication",
      id: base.pub.id,
      targetFolderId: base.target.folderId,
    });
  }
}
function readMember(ctx, resource, operation) {
  if (!operation.view || operation.view === "direct")
    return readScope(ctx, resource, operation);
  let root;
  if (operation.view === "publication") {
    const value = publication(ctx, operation.publicationId);
    root = { kind: "document", id: value.doc.id, revisionId: value.rev.id };
  } else {
    requireFact(operation.view === "proposal-snapshot", "invalid-scope");
    const value = proposal(ctx, operation.proposalId);
    root = { kind: "document", id: value.doc.id, revisionId: value.rev.id };
  }
  readScope(ctx, root, operation);
  if (operation.view === "proposal-snapshot") {
    const value = proposal(ctx, operation.proposalId);
    if (value.p.expectedPublicationId !== null) {
      const base = publication(ctx, value.p.expectedPublicationId);
      readScope(
        ctx,
        { kind: "document", id: base.doc.id, revisionId: base.rev.id },
        operation,
      );
    }
  }
  requireFact(
    ctx.members.has(JSON.stringify([resource.id, resource.revisionId])),
    "invalid-scope",
  );
}
function write(ctx, resource, operation) {
  requireFact(resource?.kind === "document", "invalid-scope");
  requireFact(
    operation.detach !== true && operation.protectedChange !== true,
    "gate-closed",
  );
  const doc = document(ctx, resource.id);
  const value = documentAccess(
    ctx,
    doc,
    doc.visibility === "private" ? "reader" : "contributor",
  );
  requireFact(
    doc.visibility !== "private" || doc.authorId === ctx.actor.id,
    "forbidden",
  );
  // DG-301: a rename is an asset Co-owner's, not its Contributor's.
  if (operation.rename === true && doc.visibility !== "private")
    requireCoOwnerChange(value);
  ownContent(ctx, () => traverse(ctx, doc.id, doc.headRevisionId));
  return value;
}
/**
 * DG-584: `table.rows.write`, the RS-45 contract's section 5. The table's
 * own `rows` setting comes in `operation.rows` (`{change, own, people}`, as
 * the service read it from the head revision the same transaction decided
 * to read). Folder owners and asset Co-owners (and a private table's author)
 * always write; below that, `change` decides: `contributors` (default) for
 * contributors, `readers` for everyone who reads the head, `chosen` for the
 * listed people who also read it, `owners` for nobody else. With `own: true`
 * those below owner level pass only with `operation.ownRows: true`, and the
 * write then touches only rows they created (the guarded statement checks).
 */
const ROW_CHANGE = ["owners", "contributors", "readers", "chosen"];
function rowsWrite(ctx, resource, operation) {
  requireFact(resource?.kind === "document", "invalid-scope");
  const doc = document(ctx, resource.id);
  requireFact(doc.kind === "table", "invalid-scope");
  const rows = operation.rows ?? {};
  requireFact(
    rows !== null &&
      typeof rows === "object" &&
      !Array.isArray(rows) &&
      Object.keys(rows).every((k) => ["change", "own", "people"].includes(k)),
    "invalid-scope",
  );
  const change = rows.change ?? "contributors";
  requireFact(ROW_CHANGE.includes(change), "invalid-scope");
  requireFact(
    rows.own === undefined || typeof rows.own === "boolean",
    "invalid-scope",
  );
  const people = rows.people ?? [];
  requireFact(Array.isArray(people) && people.every(string), "invalid-scope");
  requireFact(
    operation.ownRows === undefined || typeof operation.ownRows === "boolean",
    "invalid-scope",
  );
  // Rows are read on the head; whoever writes must read it. DG-588: someone
  // who reads only the publication names it, and must read that.
  const value = documentAccess(ctx, doc, "reader");
  const publicationId = operation.publicationId ?? null;
  if (publicationId === null)
    ownContent(ctx, () => traverse(ctx, doc.id, doc.headRevisionId));
  else {
    const read = publication(ctx, publicationId);
    requireFact(
      read.target.id === doc.id && doc.publicationId === publicationId,
      "invalid-scope",
    );
    ownContent(ctx, () =>
      traverse(ctx, read.doc.id, read.rev.id, {
        kind: "publication",
        id: publicationId,
        targetFolderId: doc.folderId,
      }),
    );
  }
  if (doc.visibility === "private") {
    requireFact(doc.authorId === ctx.actor.id, "forbidden");
    return value;
  }
  if (value.folderRole === "folder-owner" || value.assetRole === "co-owner")
    return value;
  // DG-588: a table in Public stays its publisher's to fill in, where nobody
  // but an administrator holds a role above reader.
  if (
    doc.ownerId === ctx.actor.id &&
    publicArea(ctx, folderRole(ctx, doc.folderId).boundaryId)
  )
    return value;
  const rank = roles.indexOf(value.role);
  const allowed =
    change === "contributors"
      ? rank >= roles.indexOf("contributor")
      : change === "readers"
        ? rank >= roles.indexOf("reader")
        : change === "chosen"
          ? people.includes(ctx.actor.id)
          : false;
  requireFact(allowed, "forbidden");
  if (rows.own === true) requireFact(operation.ownRows === true, "forbidden");
  return value;
}
/**
 * DG-591: who takes a table out as a file whatever the download switch says,
 * and who sets that switch: the document's owner, the owners of its folder
 * and its Co-owners; for a private one its author alone. An owned table's
 * rights are its topmost parent's (`documentAccess`), so are these.
 */
function ownsDownloads(ctx, doc, value) {
  if (doc.visibility === "private") return doc.authorId === ctx.actor.id;
  return (
    value.folderRole === "folder-owner" ||
    value.assetRole === "co-owner" ||
    doc.ownerId === ctx.actor.id
  );
}
/**
 * DG-591: `table.download`, taking a table or a workbook out as a file.
 * Whoever reads it (its head, or the publication `operation.publicationId`
 * names) passes while `operation.downloadAllowed` is true: the switch of the
 * topmost document, read by the service in the same transaction. Its owners
 * always pass.
 */
function tableDownload(ctx, resource, operation) {
  requireFact(resource?.kind === "document", "invalid-scope");
  const doc = document(ctx, resource.id);
  requireFact(["table", "workbook"].includes(doc.kind), "invalid-scope");
  requireFact(typeof operation.downloadAllowed === "boolean", "invalid-scope");
  const value = documentAccess(ctx, doc, "reader");
  const publicationId = operation.publicationId ?? null;
  if (publicationId === null)
    ownContent(ctx, () => traverse(ctx, doc.id, doc.headRevisionId));
  else {
    const read = publication(ctx, publicationId);
    requireFact(
      read.target.id === doc.id && doc.publicationId === publicationId,
      "invalid-scope",
    );
    ownContent(ctx, () =>
      traverse(ctx, read.doc.id, read.rev.id, {
        kind: "publication",
        id: publicationId,
        targetFolderId: doc.folderId,
      }),
    );
  }
  requireFact(
    operation.downloadAllowed || ownsDownloads(ctx, doc, value),
    "forbidden",
  );
}
/** DG-591: `table.download.manage`, setting that switch; never on what another document holds. */
function tableDownloadManage(ctx, resource, operation) {
  requireFact(resource?.kind === "document", "invalid-scope");
  const doc = document(ctx, resource.id);
  requireFact(DOWNLOAD_HOLDERS.includes(doc.kind), "invalid-scope");
  const value = documentAccess(ctx, doc, "reader");
  requireFact(ownsDownloads(ctx, doc, value), "forbidden");
  notOwned(doc, operation);
}
/** DG-590: reads `doc` as its current publication `publicationId` shows it. */
function readsPublished(ctx, doc, publicationId) {
  const read = publication(ctx, publicationId);
  requireFact(
    read.target.id === doc.id && doc.publicationId === publicationId,
    "invalid-scope",
  );
  ownContent(ctx, () =>
    traverse(ctx, read.doc.id, read.rev.id, {
      kind: "publication",
      id: publicationId,
      targetFolderId: doc.folderId,
    }),
  );
}
/**
 * DG-590: whether the actor, or a group of theirs, is named in the document's
 * own grants, whatever the role. Everyone signed in is nobody by name.
 */
function namedOn(ctx, doc) {
  const { boundaryId } = folderRole(ctx, doc.folderId);
  return (
    assetGrantable(ctx, doc, boundaryId) &&
    assetGrantsOf(ctx, doc).some(
      ({ principal: p }) =>
        (p.type === "user" && p.objectId === ctx.actor.objectId) ||
        (p.type === "group" && ctx.actor.groupIds.includes(p.objectId)),
    )
  );
}
/**
 * DG-590: `form.answer`, answering a form and reading its questions, one's own
 * answers and its totals: for whoever reads the form's publication, or is
 * named on the form. `operation.publicationId` is service evidence, read from
 * the stored published form in the same transaction: the publication the form
 * went out with, or null where it went to chosen people. Without that evidence
 * nobody passes. The table is never looked at, and passing says nothing about
 * it. Whether the form still takes answers is no matter of rights
 * (`form-closed`, form-answers.mjs).
 */
function formAnswer(ctx, resource, operation) {
  requireFact(resource?.kind === "document", "invalid-scope");
  const doc = document(ctx, resource.id);
  const { publicationId } = operation;
  requireFact(
    doc.kind === "form" && (publicationId === null || string(publicationId)),
    "invalid-scope",
  );
  requireFact(doc.visibility === "shared", "forbidden");
  if (namedOn(ctx, doc)) return;
  requireFact(publicationId !== null, "forbidden");
  readsPublished(ctx, doc, publicationId);
}
/**
 * DG-590: `form.answers.read`, reading everybody's answers, private ones
 * included: for whoever reads the head of the form's table. The resource is
 * the table, so a right on the form counts nothing. No publication opens them:
 * private answers never enter one (RS-45 contract, section 5), so a caller
 * that names one is refused.
 */
function formAnswersRead(ctx, resource, operation) {
  requireFact(resource?.kind === "document", "invalid-scope");
  const doc = document(ctx, resource.id);
  requireFact(
    doc.kind === "table" && operation.publicationId === undefined,
    "invalid-scope",
  );
  documentAccess(ctx, doc, "reader");
  ownContent(ctx, () => traverse(ctx, doc.id, doc.headRevisionId));
}
/** What a table is taken out of: itself, or the document that holds it. */
const DOWNLOAD_HOLDERS = Object.freeze([
  "table",
  "workbook",
  "doc",
  "story",
  "whiteboard",
  "chart",
]);
function owners(ctx, ownerIds, grants) {
  requireFact(
    Array.isArray(ownerIds) &&
      ownerIds.length > 0 &&
      new Set(ownerIds).size === ownerIds.length,
    "forbidden",
  );
  const seen = new Set();
  for (const grant of grants) {
    const p = grant.principal;
    requireFact(grantPrincipal(ctx, p, grant.role));
    const key = JSON.stringify([p.tenantId, p.type, p.objectId]);
    requireFact(!seen.has(key));
    seen.add(key);
    if (p.type === "user" && grant.role === "folder-owner")
      requireFact(
        ownerIds.some(
          (id) => record(ctx, "subjects", id).objectId === p.objectId,
        ),
      );
  }
  let accountable = false;
  for (const id of ownerIds) {
    const subject = record(ctx, "subjects", id);
    if (subject.eligible === true) {
      directoryEvidence(ctx, subject);
      accountable = true;
    }
    requireFact(
      grants.some(
        (grant) =>
          grant.role === "folder-owner" &&
          grant.principal?.type === "user" &&
          grant.principal.objectId === subject.objectId &&
          grant.principal.tenantId === ctx.facts.tenantId,
      ),
      "forbidden",
    );
  }
  requireFact(accountable, "forbidden");
}
/**
 * G-RESTRICTED-ADMIN authority. It comes only from service-loaded evidence
 * bound to the authenticated actor (`facts.administrator`); a title,
 * `deploymentRole`, operation flag or gate fact never supplies it. Absent
 * evidence keeps the administrator gate closed. It authorizes root bootstrap,
 * the Public root and orphan-owner recovery, and makes the actor the owner
 * of every folder in the Public area (folderRole); it never grants a read of
 * any other folder, document or history.
 */
function administrator(ctx) {
  requireFact(administratorEvidence(ctx), "gate-closed");
}
/**
 * Whether current administrator evidence bound to the actor is present.
 * Absent evidence is simply false (the Public rule then treats the actor as
 * everyone else); evidence that is present but not the actor's, incomplete
 * or stale is a refusal, never silently ignored.
 */
function administratorEvidence(ctx) {
  const e = ctx.facts.administrator;
  if (e === undefined || e === null) return false;
  requireFact(
    typeof e === "object" &&
      e.administrator === true &&
      e.complete === true &&
      e.tenantId === ctx.facts.tenantId &&
      e.subjectId === ctx.actor.id &&
      e.objectId === ctx.actor.objectId &&
      e.identityVersion === ctx.actor.identityVersion &&
      string(e.source) &&
      time(e.verifiedAt) &&
      time(e.expiresAt) &&
      e.verifiedAt <= ctx.now &&
      ctx.now < e.expiresAt,
    "forbidden",
  );
  return true;
}
function eligibleAssignee(ctx, id) {
  const subject = record(ctx, "subjects", id);
  try {
    directoryEvidence(ctx, subject);
  } catch {
    // An ineligible selection is not the actor's authentication failure.
    throw new Denial("ineligible-owner");
  }
  return subject;
}
/**
 * Proven standing of a recorded explicit owner: fresh, complete directory
 * evidence that the subject is still eligible, or that it is no longer
 * eligible (offboarded, disabled, guest, outside the eligibility groups).
 * Fresh evidence of an Atlas suspension (`suspended:true` with
 * `suspendedBy`, read from the subject row in the deciding transaction)
 * also counts as no longer eligible, even while the directory still allows
 * the person, but never for the administrator who made the suspension
 * (`separation-of-duties`): one administrator must not be able to orphan a
 * folder and hand it over. Anything else is unknown and fails closed.
 */
function ownerStanding(ctx, subject) {
  requireFact(
    subject.complete === true &&
      subject.tenantId === ctx.facts.tenantId &&
      time(subject.verifiedAt) &&
      time(subject.expiresAt) &&
      time(ctx.now) &&
      subject.verifiedAt <= ctx.now &&
      ctx.now < subject.expiresAt,
  );
  if (subject.suspended === true) {
    requireFact(string(subject.suspendedBy) && string(ctx.actor?.id));
    requireFact(subject.suspendedBy !== ctx.actor.id, "separation-of-duties");
    return "ineligible";
  }
  if (subject.eligible === true && subject.revoked !== true) return "eligible";
  requireFact(subject.eligible === false || subject.revoked === true);
  return "ineligible";
}
/**
 * An orphaned folder has no eligible explicit owner anywhere on its inherited
 * path up to and including its access boundary, and no group holds
 * folder-owner there (group members could still recover it through ordinary
 * folder administration). Returns the folder's former explicit owners.
 */
function orphanOwners(ctx, folderId) {
  const { boundaryId } = folderPrincipals(ctx, folderId);
  // Every administrator owns the Public area through their role (DG-126):
  // its recorded owner leaving never orphans it.
  requireFact(!publicArea(ctx, boundaryId), "owner-present");
  const seen = new Set();
  for (let id = folderId; id !== null;) {
    requireFact(!seen.has(id) && seen.size < ctx.limits.maxFolderDepth);
    seen.add(id);
    const folder = record(ctx, "folders", id);
    requireFact(
      !collection(ctx, "grants")[id].some(
        (grant) =>
          grant.role === "folder-owner" && grant.principal.type === "group",
      ),
      "owner-present",
    );
    for (const ownerId of folder.ownerIds)
      requireFact(
        ownerStanding(ctx, record(ctx, "subjects", ownerId)) === "ineligible",
        "owner-present",
      );
    if (folder.accessMode === "restricted") break;
    id = folder.parentId;
  }
  return record(ctx, "folders", folderId).ownerIds;
}
function principalKey(principal) {
  return JSON.stringify([
    principal.tenantId,
    principal.type,
    principal.objectId,
  ]);
}
function recoverOrphanOwner(ctx, resource, operation) {
  const target = record(ctx, "folders", resource.id);
  const former = orphanOwners(ctx, target.id);
  // Recovery never changes inheritance: a restricted child stays restricted,
  // so parent owners gain nothing from it.
  requireFact(
    operation.accessMode === target.accessMode &&
      Array.isArray(operation.ownerIds) &&
      operation.ownerIds.length === 1 &&
      Array.isArray(operation.grants) &&
      operation.grants.length <= ctx.limits.maxClosureNodes,
    "invalid-scope",
  );
  const [ownerId] = operation.ownerIds;
  // Self-assignment would turn administrator authority into content access.
  requireFact(
    ownerId !== ctx.actor.id && !former.includes(ownerId),
    "forbidden",
  );
  const assignee = eligibleAssignee(ctx, ownerId);
  const formerObjects = new Set(
    former.map((id) => record(ctx, "subjects", id).objectId),
  );
  // Exactly the current explicit grants, minus the former owners' owner
  // grants, plus one folder-owner grant for the assignee.
  const expected = new Map();
  for (const grant of collection(ctx, "grants")[target.id])
    if (!(
      grant.principal.type === "user" &&
      grant.role === "folder-owner" &&
      formerObjects.has(grant.principal.objectId)
    ))
      expected.set(principalKey(grant.principal), grant.role);
  expected.set(
    principalKey({
      tenantId: ctx.facts.tenantId,
      type: "user",
      objectId: assignee.objectId,
    }),
    "folder-owner",
  );
  const proposed = new Map();
  for (const grant of operation.grants) {
    requireFact(
      grant?.principal && roles.includes(grant.role),
      "invalid-scope",
    );
    proposed.set(principalKey(grant.principal), grant.role);
  }
  requireFact(
    proposed.size === operation.grants.length &&
      proposed.size === expected.size &&
      [...expected].every(([key, role]) => proposed.get(key) === role),
    "invalid-scope",
  );
  owners(ctx, operation.ownerIds, operation.grants);
  const facts = ctx.facts;
  folderPrincipals(
    {
      ...ctx,
      facts: {
        ...facts,
        folders: {
          ...facts.folders,
          [target.id]: { ...target, ownerIds: [...operation.ownerIds] },
        },
        grants: { ...facts.grants, [target.id]: operation.grants },
      },
    },
    target.id,
  );
}
/**
 * Personal owner of the tree containing `folderId`, or null for a team tree.
 * Service-loaded evidence (`facts.personalAreas`); absence fails closed.
 */
function personalArea(ctx, folderId) {
  const areas = collection(ctx, "personalAreas");
  requireFact(own(areas, folderId));
  const owner = areas[folderId];
  requireFact(owner === null || string(owner));
  return owner;
}
function personalOwnerOf(folder) {
  requireFact(
    folder.personalOwnerId === undefined ||
      folder.personalOwnerId === null ||
      string(folder.personalOwnerId),
  );
  return folder.personalOwnerId ?? null;
}
/**
 * A restricted folder inside a Personal tree keeps the area's owner among its
 * explicit owners, so nobody can fence the owner out of their own area.
 */
function keepsPersonalOwner(ctx, folderId, operation) {
  const owner = personalArea(ctx, folderId);
  if (owner !== null && operation.accessMode === "restricted")
    requireFact(operation.ownerIds.includes(owner), "forbidden");
}
/** The fixed area slot of a folder (migration 019), or null. */
function slotOf(folder) {
  requireFact(
    folder.slot === undefined || folder.slot === null || string(folder.slot),
  );
  return folder.slot ?? null;
}
// DG-298 (migration 063): the sections Products, Assets, Projects, Templates
// and Examples; the former Diagrams, Documents and Components sections are
// ordinary folders below Assets. DG-299 (migration 064): the former Catalog
// section is the root of its own area (slot catalog-root), which has no
// fixed children.
const PUBLIC_CHILD_SLOTS = Object.freeze([
  "public-assets",
  "public-templates",
  "public-examples",
  "public-projects",
  "public-products",
]);
// Below the Public root only a person's co-owner grant means anything
// (DG-134): a reader, contributor, group or everyone grant there would count
// for nothing, so none may be granted.
function publicCoOwnerGrants(grants) {
  return (
    Array.isArray(grants) &&
    grants.every(
      (grant) =>
        grant?.role === "folder-owner" && grant.principal?.type === "user",
    )
  );
}

/**
 * The access a new or changed ordinary folder inside a curated area may
 * have. It inherits, with co-owner grants only (DG-134): one boundary, the
 * area root. Or, since the owner request of 2026-11-06 ("only people I
 * choose" when publishing a folder), it is a hidden Public folder: a
 * restricted boundary whose grants are people only, co-owners or readers,
 * that keeps every co-owner of the Public folder above it as a co-owner
 * (whoever owns the folder a person publishes into owns everything below
 * it). Products and Projects are always visible to everyone, so no folder
 * under them is hidden, and the Catalog area has none either. A folder
 * already inside a hidden folder may be hidden again; its walk ends at that
 * hidden folder, which met these rules when it was made.
 */
function curatedFolderAccess(ctx, parentId, operation, slot) {
  if (operation.accessMode === "inherited") {
    requireFact(publicCoOwnerGrants(operation.grants), "forbidden");
    return;
  }
  requireFact(
    operation.accessMode === "restricted" &&
      Array.isArray(operation.grants) &&
      operation.grants.every(
        (grant) =>
          ["folder-owner", "reader"].includes(grant?.role) &&
          grant.principal?.type === "user",
      ) &&
      slot === null &&
      string(parentId),
    "forbidden",
  );
  const { boundaryId, ordinaryOwners } = folderPrincipals(ctx, parentId);
  for (let id = parentId; ;) {
    const folder = record(ctx, "folders", id);
    requireFact(
      !["public-projects", "public-products"].includes(slotOf(folder)) &&
        (folder.parentId !== null || slotOf(folder) === "public-root"),
      "forbidden",
    );
    if (id === boundaryId) break;
    id = folder.parentId;
  }
  for (const objectId of ordinaryOwners)
    requireFact(
      operation.grants.some(
        (grant) =>
          grant.role === "folder-owner" &&
          grant.principal.objectId === objectId,
      ),
      "forbidden",
    );
}

/**
 * Whether the access boundary `boundaryId` (a restricted folder or a root)
 * lies in a curated area: the Public area (owner decision 2026-10-10,
 * DG-126) or, since DG-299 (owner decision 2026-11-01), the Catalog area,
 * which is curated exactly like Public. A root answers from its own slot; a
 * restricted folder below a root needs the service-loaded walk to its root
 * (`facts.publicAreas`, true for both curated areas), whose absence fails
 * closed.
 */
function publicArea(ctx, boundaryId) {
  const boundary = record(ctx, "folders", boundaryId);
  if (boundary.parentId === null) return curatedRootSlot(slotOf(boundary));
  const areas = collection(ctx, "publicAreas");
  requireFact(own(areas, boundaryId) && typeof areas[boundaryId] === "boolean");
  return areas[boundaryId];
}
/**
 * Whether the access boundary `boundaryId` lies in a Personal area. A root answers from its own
 * `personalOwnerId`; a restricted folder below a root needs the service-loaded walk to its root
 * (`facts.personalAreas`, loaded with `facts.publicAreas`). Missing evidence answers false: the
 * reader keeps the published-only rule.
 */
function personalBoundary(ctx, boundaryId) {
  const boundary = record(ctx, "folders", boundaryId);
  if (boundary.parentId === null) return personalOwnerOf(boundary) !== null;
  const areas = ctx.facts.personalAreas;
  if (
    ctx.facts.complete?.personalAreas !== true ||
    !areas ||
    !own(areas, boundaryId)
  )
    return false;
  return personalArea(ctx, boundaryId) !== null;
}
/**
 * The Public root, and the Catalog root (DG-299) the same way: exactly one
 * restricted root, owned by the administrator creating it and readable by
 * everyone signed in. Administrator evidence is checked by the caller; the
 * database keeps each root unique.
 */
function provisionPublicRoot(ctx, resource, operation) {
  requireFact(Object.keys(resource).length === 1, "invalid-scope");
  requireFact(
    operation.accessMode === "restricted" &&
      Array.isArray(operation.ownerIds) &&
      operation.ownerIds.length === 1 &&
      operation.ownerIds[0] === ctx.actor.id &&
      Array.isArray(operation.grants) &&
      operation.grants.length === 2 &&
      operation.grants.some(
        (g) =>
          g?.role === "folder-owner" &&
          g.principal?.type === "user" &&
          g.principal.objectId === ctx.actor.objectId,
      ) &&
      operation.grants.some(
        (g) =>
          g?.role === "reader" &&
          g.principal?.type === EVERYONE_SIGNED_IN &&
          g.principal.objectId === ctx.facts.tenantId,
      ),
    "forbidden",
  );
  owners(ctx, operation.ownerIds, operation.grants);
}
/**
 * A fixed child named by `operation.slot`: one of the Public root's fixed
 * folders, created under the Public root (by an administrator, who alone
 * owns there). A Personal root has no fixed folders (DG-297). Fixed folders
 * inherit; the database holds their names and their uniqueness per parent.
 */
function fixedChild(ctx, parent, operation) {
  if (operation.slot === undefined) return;
  requireFact(
    string(operation.slot) && operation.accessMode === "inherited",
    "invalid-scope",
  );
  // System-provisioned: the actor is its only owner, with the matching
  // folder-owner grant and nothing else (the area root carries the readers).
  requireFact(
    Array.isArray(operation.ownerIds) &&
      operation.ownerIds.length === 1 &&
      operation.ownerIds[0] === ctx.actor.id &&
      Array.isArray(operation.grants) &&
      operation.grants.length === 1 &&
      operation.grants[0]?.role === "folder-owner" &&
      operation.grants[0]?.principal?.type === "user" &&
      operation.grants[0].principal.objectId === ctx.actor.objectId,
    "forbidden",
  );
  if (PUBLIC_CHILD_SLOTS.includes(operation.slot))
    requireFact(
      parent.parentId === null && slotOf(parent) === PUBLIC_ROOT_SLOT,
      "forbidden",
    );
  // DG-320: the three Design sections, only directly below the Design root
  // and only by an administrator. A whole-area design owner owns the root
  // (folderRole) but provisions nothing: the sections are the area's shape.
  else if (DESIGN_SECTION_SLOTS.includes(operation.slot))
    requireFact(
      parent.parentId === null &&
        slotOf(parent) === DESIGN_ROOT_SLOT &&
        administratorEvidence(ctx),
      "forbidden",
    );
  // DG-297 (owner decision 2026-11-01): a Personal area has no fixed
  // folders, so a Personal slot is an unknown one.
  else requireFact(false, "invalid-scope");
}
/**
 * The actor's own Personal root: exactly one restricted root owned by the
 * actor alone. No administrator evidence is involved or consulted.
 */
function provisionPersonalRoot(ctx, resource, operation) {
  requireFact(Object.keys(resource).length === 1, "invalid-scope");
  requireFact(
    operation.accessMode === "restricted" &&
      Array.isArray(operation.ownerIds) &&
      operation.ownerIds.length === 1 &&
      operation.ownerIds[0] === ctx.actor.id &&
      Array.isArray(operation.grants) &&
      operation.grants.length === 1 &&
      operation.grants[0]?.role === "folder-owner" &&
      operation.grants[0]?.principal?.type === "user" &&
      operation.grants[0].principal.objectId === ctx.actor.objectId,
    "forbidden",
  );
  owners(ctx, operation.ownerIds, operation.grants);
}
const PROSPECTIVE_ROOT = "\u0000prospective-root";
function bootstrapRoot(ctx, resource, operation) {
  requireFact(Object.keys(resource).length === 1, "invalid-scope");
  requireFact(
    ["inherited", "restricted"].includes(operation.accessMode),
    "invalid-scope",
  );
  requireFact(
    Array.isArray(operation.grants) && Array.isArray(operation.ownerIds),
    "invalid-scope",
  );
  for (const id of operation.ownerIds) eligibleAssignee(ctx, id);
  owners(ctx, operation.ownerIds, operation.grants);
  const facts = ctx.facts;
  folderPrincipals(
    {
      ...ctx,
      facts: {
        ...facts,
        folders: {
          ...facts.folders,
          [PROSPECTIVE_ROOT]: {
            id: PROSPECTIVE_ROOT,
            tenantId: facts.tenantId,
            parentId: null,
            accessMode: operation.accessMode,
            ownerIds: [...operation.ownerIds],
          },
        },
        grants: { ...facts.grants, [PROSPECTIVE_ROOT]: operation.grants },
      },
    },
    PROSPECTIVE_ROOT,
  );
}
export function provePublicationAudience({
  targetDocumentId,
  targetFolderId,
  revisionId,
  facts,
} = {}) {
  return guarded(facts, () => {
    const ctx = context(facts, null, null, false);
    const rev = record(ctx, "revisions", revisionId);
    const { doc } = revision(ctx, rev.documentId, rev.id);
    let candidate;
    if (targetDocumentId === undefined) {
      // A new document of `targetFolderId` (DG-128), published from a
      // shared document with no copy origin.
      record(ctx, "folders", targetFolderId);
      requireFact(
        doc.visibility === "shared" && doc.lineage === null,
        "invalid-scope",
      );
      candidate = { id: targetFolderId, folderId: targetFolderId };
    } else {
      const target = document(ctx, targetDocumentId);
      requireFact(target.visibility === "shared", "audience-unproven");
      requireFact(
        doc.visibility === "shared"
          ? reviewedAgainst(doc, target)
          : doc.lineage?.sourceDocumentId === target.id,
        "invalid-scope",
      );
      candidate = { id: target.id, folderId: target.folderId };
    }
    requireFact(rev.valid === true, "audience-unproven");
    const audience = folderPrincipals(ctx, candidate.folderId).principals;
    traverse(
      ctx,
      doc.id,
      rev.id,
      {
        kind: "candidate",
        id: candidate.id,
        targetFolderId: candidate.folderId,
      },
      0,
      audience,
    );
  });
}
/** Current approval authority only, for an already-stored idempotent success.
 * The service checks this before returning that success; it must use the normal
 * publication.approve action before creating any new publication.
 *
 * DG-611: `packageInPlace: true` is the review core's alone, for a member of a design system in
 * a folder that the package publishes in place (`folderSystemMember` instead of `reviewer`); the
 * package itself is approved without it. Any other value keeps the ordinary rule.
 *
 * The in-place path is not reached only by the folder publish (`publishFolderSystem`): the
 * ordinary approval, `approveProposal` (and MCP `proposal_approve`), runs the same approval step
 * (`approveIn`, then `publishPackageProposal`), which passes `packageInPlace` for every member of
 * a package proposed to itself in a Personal or team folder. For such a member this is the
 * approval's authority itself, not only a stored-success re-check, so a change here changes who
 * may publish a folder design system by either route.
 */
export function authorizePublicationApprover({
  actor,
  proposalId,
  facts,
  now,
  packageInPlace = false,
} = {}) {
  return guarded(facts, () => {
    const ctx = context(facts, actor, now);
    const { p, target, doc, rev } = proposal(ctx, proposalId);
    requireFact(!target.missing, "not-found");
    requireFact(
      (packageInPlace === true
        ? folderSystemMember(ctx, target, doc)
        : reviewer(ctx, target, p)) && rev.valid === true,
      "forbidden",
    );
    traverse(ctx, doc.id, rev.id, {
      kind: "proposal",
      id: p.id,
      targetFolderId: target.folderId,
    });
    if (p.expectedPublicationId !== null) {
      const base = publication(ctx, p.expectedPublicationId);
      traverse(ctx, base.doc.id, base.rev.id, {
        kind: "publication",
        id: base.pub.id,
        targetFolderId: target.folderId,
      });
    }
  });
}
/**
 * DG-262: whether current administrator evidence bound to `actor` is
 * present in `facts` (an administrator in the Public area, where the facts
 * carry that evidence; elsewhere it is absent and the answer is `gate-closed`).
 * Inspection authority only, like authorizeFolderManager.
 */
export function authorizeAdministrator({ actor, facts, now } = {}) {
  return guarded(facts, () => administrator(context(facts, actor, now)));
}
/**
 * Who may hand a shared document to a new owner (DG-73, widened by DG-276, owner decision
 * 2026-10-29): a current owner of its folder, or the document's own owner while they can still
 * read that folder (in Public that is a reader). A private draft never (`gate-closed`).
 * Returns the document and whether the actor owns its folder.
 */
function ownerChange(ctx, documentId) {
  const doc = document(ctx, documentId);
  requireFact(doc.visibility === "shared", "gate-closed");
  const manages = access(ctx, doc.folderId).role === "folder-owner";
  requireFact(manages || doc.ownerId === ctx.actor.id, "forbidden");
  notOwned(doc);
  return { doc, manages };
}
/**
 * DG-276: inspection authority for changing a shared document's owner (`ownerChange`), checked
 * before any directory work; the change itself evaluates `document.owner.manage` with its
 * assignee.
 */
export function authorizeOwnerChange({ actor, documentId, facts, now } = {}) {
  return guarded(facts, () => {
    ownerChange(context(facts, actor, now), documentId);
  });
}
/** Inspection authority only; mutations must evaluate their complete proposal. */
export function authorizeFolderManager({ actor, folderId, facts, now } = {}) {
  return guarded(facts, () =>
    access(context(facts, actor, now), folderId, "folder-owner"),
  );
}
/**
 * Whether `actor` may read the target folder of a folder proposal `p`
 * (DG-128); a review shows that folder's path only then. False for a
 * document proposal and for a folder deleted since submission.
 */
export function folderReadable(p, facts, actor, now) {
  return (
    p.targetFolderId !== null &&
    facts.folders?.[p.targetFolderId] !== undefined &&
    evaluatePolicy({
      facts,
      actor,
      now,
      action: "folder.read",
      resource: { kind: "folder", id: p.targetFolderId },
    }).allowed
  );
}
export function evaluatePolicy({
  actor,
  action,
  resource,
  facts,
  operation = {},
  now,
} = {}) {
  // `resource.move` reports what an allowed move exposes (see moveExposure);
  // a denial never carries it.
  let exposure;
  // DG-301: an allowed partial read (`operation.partial`) lists the parts the
  // reader cannot read (see `partially`). Opening a diagram and reading its
  // versions (`document.read`, `history.read`) ask for it, so a part the
  // reader cannot read does not hide the diagram; writes never degrade.
  let unavailableParts;
  const decision = guarded(facts, () => {
    requireFact(POLICY_ACTIONS.includes(action), "forbidden");
    if (["health.public", "version.public"].includes(action)) {
      requireFact(
        resource == null || resource.kind === "process",
        "invalid-scope",
      );
      return;
    }
    const ctx = context(facts, actor, now, true, action !== "session.read");
    requireFact(
      operation.detach !== true && operation.protectedChange !== true,
      "gate-closed",
    );
    if (operation.partial === true) {
      requireFact(
        ["document.read", "history.read", "asset.read"].includes(action),
        "invalid-scope",
      );
      ctx.partial = true;
      ctx.unavailable = unavailableParts = [];
    }
    // DG-590: see `formText`.
    if (operation.identityOnly !== undefined)
      requireFact(
        typeof operation.identityOnly === "boolean" &&
          ["document.read", "publication.read"].includes(action),
        "invalid-scope",
      );
    const kind = (...kinds) =>
      requireFact(
        resource && kinds.includes(resource.kind) && string(resource.id),
        "invalid-scope",
      );
    const folder = (minimum = "reader") => {
      kind("folder");
      return access(ctx, resource.id, minimum);
    };
    switch (action) {
      case "session.read":
        requireFact(
          resource == null || resource.kind === "session",
          "invalid-scope",
        );
        return;
      case "document.deleted.read":
      case "document.restore": {
        kind("document");
        const tombstone = record(ctx, "documents", resource.id);
        requireFact(time(Date.parse(tombstone.deletedAt)), "not-found");
        const current = access(ctx, tombstone.folderId);
        requireFact(
          tombstone.visibility === "private"
            ? tombstone.authorId === actor.id
            : current.role === "folder-owner" || tombstone.ownerId === actor.id,
          "forbidden",
        );
        const chartTable = isChartTable(ctx, tombstone);
        // DG-593: a chart's table that went to the Trash alone comes back as a
        // table of the library, never into the chart, so it is decided as one
        // whatever has become of the chart and the document above it.
        // `trashedAlone` is service evidence, read from the stored row.
        const alone =
          chartTable &&
          operation.trashedAlone === true &&
          operation.withParent !== true;
        if (!alone && (tombstone.kind !== "table" || chartTable))
          notOwned(tombstone, operation);
        const prospective = {
          ...facts,
          documents: {
            ...facts.documents,
            [tombstone.id]: {
              ...tombstone,
              deletedAt: null,
              ...(alone && { parentDocumentId: null }),
            },
          },
        };
        const restored = { ...ctx, facts: prospective };
        document(restored, tombstone.id);
        traverse(restored, tombstone.id, tombstone.headRevisionId, {
          kind: "mutation",
          id: tombstone.id,
          targetFolderId: tombstone.folderId,
        });
        if (tombstone.publicationId !== null) {
          // Audience proof must traverse afresh: actor-closure memoization is
          // not evidence that every current publication principal can read a source.
          const audienceContext = context(prospective, actor, now);
          const resumed = publication(audienceContext, tombstone.publicationId);
          requireFact(resumed.target.id === tombstone.id, "invalid-scope");
          traverse(
            audienceContext,
            resumed.doc.id,
            resumed.rev.id,
            {
              kind: "publication",
              id: resumed.pub.id,
              targetFolderId: tombstone.folderId,
            },
            0,
            folderPrincipals(audienceContext, tombstone.folderId).principals,
          );
        }
        return;
      }
      case "mcp.connect":
        // Owner decision of 2026-10-04 (DG-82): the hosted MCP endpoint is
        // reached only with the person's own personal API key, which then
        // acts with exactly the person's permissions; a browser session
        // (cookie) never connects. `credential` is "api-key" only for an
        // actor the service context rechecked against its key row
        // (recheckApiKey) in this transaction. Needs the actor's own facts
        // only, like session.read.
        requireFact(
          resource == null || resource.kind === "session",
          "invalid-scope",
        );
        requireFact(actor.credential === "api-key", "forbidden");
        return;
      case "recovery.reassign":
        administrator(ctx);
        kind("folder");
        // A Personal area is never handed to someone else.
        record(ctx, "folders", resource.id);
        requireFact(personalArea(ctx, resource.id) === null, "forbidden");
        recoverOrphanOwner(ctx, resource, operation);
        return;
      case "folder.list":
      case "folder.read":
        folder();
        return;
      case "folder.create": {
        if (resource?.kind === "root") {
          administrator(ctx);
          bootstrapRoot(ctx, resource, operation);
          return;
        }
        if (
          resource?.kind === "public-root" ||
          resource?.kind === "catalog-root" ||
          resource?.kind === "design-root"
        ) {
          requireFact(
            operation.rootBootstrap !== true && operation.recovery !== true,
            "gate-closed",
          );
          administrator(ctx);
          provisionPublicRoot(ctx, resource, operation);
          return;
        }
        if (resource?.kind === "personal-root") {
          requireFact(
            operation.rootBootstrap !== true && operation.recovery !== true,
            "gate-closed",
          );
          provisionPersonalRoot(ctx, resource, operation);
          return;
        }
        kind("folder");
        requireFact(
          operation.rootBootstrap !== true && operation.recovery !== true,
          "gate-closed",
        );
        requireFact(
          ["inherited", "restricted"].includes(operation.accessMode),
          "invalid-scope",
        );
        const { boundaryId } = folder("folder-owner");
        const parent = record(ctx, "folders", resource.id);
        // Inside a curated area a folder inherits, or is a hidden Public
        // folder (`curatedFolderAccess`).
        if (publicArea(ctx, boundaryId))
          curatedFolderAccess(
            ctx,
            resource.id,
            operation,
            operation.slot ?? null,
          );
        fixedChild(ctx, parent, operation);
        requireFact(Array.isArray(operation.grants));
        owners(ctx, operation.ownerIds, operation.grants);
        for (const id of operation.ownerIds)
          directoryEvidence(ctx, record(ctx, "subjects", id));
        keepsPersonalOwner(ctx, resource.id, operation);
        return;
      }
      case "folder.manage": {
        const { boundaryId } = folder("folder-owner");
        const target = record(ctx, "folders", resource.id);
        requireFact(
          operation.rootBootstrap !== true && operation.recovery !== true,
          "gate-closed",
        );
        requireFact(
          ["inherited", "restricted"].includes(operation.accessMode),
          "invalid-scope",
        );
        requireFact(Array.isArray(operation.grants));
        owners(ctx, operation.ownerIds, operation.grants);
        const area = personalArea(ctx, target.id);
        for (const id of operation.ownerIds) {
          const subject = record(ctx, "subjects", id);
          // Leaver rule (owner decision 2026-10-03): once a Personal area's
          // owner is proven ineligible, co-owners manage its shared folders
          // and the leaver stays listed without eligibility evidence. Only
          // fresh, complete ineligibility evidence counts; an outage or a
          // missing answer still requires (and fails) current eligibility.
          if (
            id === area &&
            (subject.eligible === false || subject.revoked === true) &&
            ownerStanding(ctx, subject) === "ineligible"
          )
            continue;
          directoryEvidence(ctx, subject);
        }
        // DG-320 (RS-27 concept §2.3): only an administrator names the
        // design owners, so the Design root and its sections are managed by
        // administrators alone; a design owner owns their content, not
        // their grants.
        if (designSlot(slotOf(target)))
          requireFact(administratorEvidence(ctx), "forbidden");
        // The Public root (and the Catalog root, DG-299, and the Design
        // root, DG-320) stays a restricted root everyone signed in reads;
        // every other folder inside a curated area stays inherited (one
        // boundary).
        if (curatedRootSlot(slotOf(target)))
          requireFact(
            target.parentId === null &&
              operation.accessMode === "restricted" &&
              operation.grants.some(
                (g) =>
                  g?.role === "reader" &&
                  g.principal?.type === EVERYONE_SIGNED_IN,
              ),
            "forbidden",
          );
        else if (publicArea(ctx, boundaryId))
          curatedFolderAccess(ctx, target.parentId, operation, slotOf(target));
        // A Personal root stays a restricted root its owner always owns.
        const personalOwner = personalOwnerOf(target);
        if (personalOwner !== null)
          requireFact(
            target.parentId === null &&
              operation.accessMode === "restricted" &&
              operation.ownerIds.includes(personalOwner) &&
              personalArea(ctx, target.id) === personalOwner,
            "forbidden",
          );
        keepsPersonalOwner(ctx, target.id, operation);
        // Validate the proposed explicit grants and normalized owner records using the same path rules.
        const updated = {
          ...facts,
          folders: {
            ...facts.folders,
            [target.id]: {
              ...target,
              accessMode: operation.accessMode,
              ownerIds: operation.ownerIds,
            },
          },
          grants: { ...facts.grants, [target.id]: operation.grants },
        };
        folderPrincipals({ ...ctx, facts: updated }, target.id);
        return;
      }
      case "folder.delete": {
        // GitHub #16: a folder goes to the Trash with everything inside it;
        // the service decides this for the folder and every subfolder, and
        // document.delete for every document. With `operation.trashRootId`
        // the same decision lists, reads and restores a folder already in
        // the Trash under that Trash entry (the root folder deleted).
        const trashRoot = operation.trashRootId;
        if (trashRoot !== undefined) {
          requireFact(string(trashRoot), "invalid-scope");
          ctx.trashRoot = trashRoot;
        }
        // The authority of folder.manage: a current effective owner (parent
        // ownership is no bypass into a restricted child). Checked first, so
        // nobody else learns anything about the folder.
        folder("folder-owner");
        const target = record(ctx, "folders", resource.id);
        requireFact(
          trashRoot === undefined
            ? target.deletedAt == null
            : target.deletedAt != null && target.deletedRootId === trashRoot,
          "not-found",
        );
        requireFact(
          operation.rootBootstrap !== true && operation.recovery !== true,
          "gate-closed",
        );
        // A fixed area folder and a Personal root are permanent (the database
        // refuses both as well).
        requireFact(slotOf(target) === null, "fixed-folder");
        requireFact(personalOwnerOf(target) === null, "personal-root");
        return;
      }
      case "document.create":
        folder("contributor");
        requireFact(operation.contentValidated === true, "forbidden");
        return;
      case "document.read":
      case "history.read":
        kind("document");
        readScope(ctx, resource, operation);
        if (operation.compareRevisionId !== undefined)
          readScope(
            ctx,
            { ...resource, revisionId: operation.compareRevisionId },
            operation,
          );
        return;
      case "reference.read":
        kind("document");
        readMember(ctx, resource, operation);
        return;
      case "document.write":
        write(ctx, resource, operation);
        return;
      case "table.rows.write":
        rowsWrite(ctx, resource, operation);
        return;
      case "table.download":
        tableDownload(ctx, resource, operation);
        return;
      case "table.download.manage":
        tableDownloadManage(ctx, resource, operation);
        return;
      case "form.answer":
        formAnswer(ctx, resource, operation);
        return;
      case "form.answers.read":
        formAnswersRead(ctx, resource, operation);
        return;
      case "catalog.write":
        kind("document");
        requireFact(
          assetKind(document(ctx, resource.id).kind)?.catalog === true &&
            document(ctx, resource.id).visibility === "shared",
          "forbidden",
        );
        write(ctx, resource, operation);
        return;
      case "document.delete": {
        kind("document");
        requireFact(operation.permanent !== true, "gate-closed");
        const doc = document(ctx, resource.id);
        const value = access(ctx, doc.folderId);
        requireFact(
          doc.visibility === "private"
            ? doc.authorId === actor.id
            : value.role === "folder-owner" || doc.ownerId === actor.id,
          "forbidden",
        );
        // DG-587: a table may leave its workbook or document for the Trash,
        // but not its chart (DG-593).
        if (doc.kind !== "table" || isChartTable(ctx, doc))
          notOwned(doc, operation);
        traverse(ctx, doc.id, doc.headRevisionId, {
          kind: "mutation",
          id: doc.id,
          targetFolderId: doc.folderId,
        });
        const references = collection(ctx, "deletionReferences")[doc.id];
        requireFact(references?.complete === true);
        requireFact(
          references.hasRetainedForeignPublication === false,
          "document-in-use",
        );
        // DG-570: a design draft under an open proposal stays until the
        // proposal is withdrawn or decided (a missing fact is none).
        requireFact(
          (references.openProposal ?? null) === null,
          "proposal-open",
        );
        return;
      }
      case "document.owner.manage": {
        kind("document");
        const { doc, manages } = ownerChange(ctx, resource.id);
        const assignee = record(ctx, "subjects", operation.ownerId);
        directoryEvidence(ctx, assignee);
        // The assignee's own access: the caller's administrator evidence is theirs, not the
        // assignee's (DG-276: an administrator owns all of Public, and their evidence named
        // for another subject is a denial, so no administrator could hand over there).
        access(
          {
            ...ctx,
            actor: assignee,
            facts: { ...ctx.facts, administrator: null },
          },
          doc.folderId,
        );
        // A folder owner reads the head directly. The document's own owner may be only a
        // reader of its folder (in Public, DG-276), so, as for document.delete, the change
        // needs the folder, not a published head.
        if (manages) traverse(ctx, doc.id, doc.headRevisionId);
        else
          traverse(ctx, doc.id, doc.headRevisionId, {
            kind: "mutation",
            id: doc.id,
            targetFolderId: doc.folderId,
          });
        return;
      }
      case "copy.create": {
        if (resource?.kind === "document") {
          // DG-542: a whiteboard's own copy, of the head its copier reads directly (a reader of
          // the publication alone copies that publication). The same destination rules.
          kind("document");
          const doc = document(ctx, resource.id);
          requireFact(
            assetKind(doc.kind)?.format === "whiteboard" &&
              resource.revisionId === doc.headRevisionId,
            "invalid-scope",
          );
          requireFact(operation.authorId === actor.id, "forbidden");
          requireFact(operation.designDraft !== true, "forbidden");
          requireFact(
            personalArea(ctx, operation.destinationFolderId) === actor.id,
            "forbidden",
          );
          access(ctx, operation.destinationFolderId, "folder-owner");
          readScope(ctx, resource);
          // The head only for whoever reads it as GET /documents/{id} does: its authoring view.
          const authority = documentAccess(ctx, doc);
          requireFact(
            draftAccess(
              {
                allowed: true,
                role: authority.role,
                personalDrafts: readsDrafts(ctx, authority),
              },
              doc,
              actor.id,
            ) !== null,
            "not-found",
          );
          notOwned(doc, operation);
          return;
        }
        kind("publication");
        const source = publication(ctx, resource.id);
        requireFact(operation.authorId === actor.id, "forbidden");
        // DG-590: a copy holds the text, so it needs the right to read it.
        formText(ctx, source.target.id, operation);
        // Copies go only into the copier's own Personal area, into a folder
        // the copier currently owns there (DG-75 owner decision, batch 5).
        requireFact(
          personalArea(ctx, operation.destinationFolderId) === actor.id,
          "forbidden",
        );
        access(ctx, operation.destinationFolderId, "folder-owner");
        // `designDraft` is trusted service evidence: set by the design draft command alone.
        if (operation.designDraft === true)
          requireDesignDraft(ctx, source.target.folderId);
        traverse(ctx, source.doc.id, source.rev.id, {
          kind: "publication",
          id: source.pub.id,
          targetFolderId: source.target.folderId,
        });
        notOwned(source.target, operation);
        return;
      }
      case "proposal.submit":
      case "proposal.read":
      case "proposal.decide":
      case "publication.approve": {
        kind("proposal");
        const value = proposal(
          ctx,
          resource.id,
          ["proposal.submit", "publication.approve"].includes(action),
          operation,
        );
        const { p, target, doc, rev } = value;
        if (target.missing) {
          // A folder proposal whose target folder was deleted (DG-128):
          // its author may still read it and withdraw it; nobody reviews it.
          requireFact(
            p.authorId === actor.id &&
              (action === "proposal.read"
                ? operation.reviewer !== true
                : action === "proposal.decide" &&
                  p.status === "submitted" &&
                  operation.decision === "withdraw"),
            "not-found",
          );
          traverse(ctx, doc.id, rev.id);
          return;
        }
        access(ctx, target.folderId);
        const isReviewer = reviewer(ctx, target, p);
        if (action === "proposal.submit") {
          requireFact(
            p.authorId === actor.id && p.status === "submitted",
            "forbidden",
          );
          traverse(ctx, doc.id, rev.id);
          notOwned(doc, operation);
          notOwned(target, operation);
        } else {
          if (action === "proposal.decide") {
            requireFact(p.status === "submitted", "forbidden");
            requireFact(
              operation.decision === "withdraw"
                ? p.authorId === actor.id
                : ["reject", "request-changes"].includes(operation.decision) &&
                    isReviewer,
              "forbidden",
            );
          } else if (action === "publication.approve") {
            // DG-611: `packageInPlace: true` is the review core's alone, for a member a folder
            // design system publishes in place (`authorizePublicationApprover`).
            const approves =
              operation.packageInPlace === true
                ? folderSystemMember(ctx, target, doc)
                : isReviewer;
            requireFact(
              p.status === "submitted" && approves && rev.valid === true,
              "forbidden",
            );
            notOwned(doc, operation);
            notOwned(target, operation);
            const proof = provePublicationAudience({
              ...(target.id === null
                ? { targetFolderId: target.folderId }
                : { targetDocumentId: target.id }),
              revisionId: rev.id,
              facts,
            });
            requireFact(proof.allowed, proof.code);
          } else
            // `reviewer: true` (the reviewable list) narrows a read to the
            // proposal's current reviewers: folder owners of the target's
            // folder or its assigned owner, the author included only then.
            requireFact(
              operation.reviewer === true
                ? isReviewer
                : p.authorId === actor.id || isReviewer,
              "forbidden",
            );
          traverse(ctx, doc.id, rev.id, {
            kind: "proposal",
            id: p.id,
            targetFolderId: target.folderId,
          });
        }
        if (p.expectedPublicationId !== null) {
          const base = publication(ctx, p.expectedPublicationId);
          traverse(ctx, base.doc.id, base.rev.id, {
            kind: "publication",
            id: base.pub.id,
            targetFolderId: target.folderId,
          });
        }
        return;
      }
      case "publication.read": {
        kind("publication");
        const value = publication(ctx, resource.id);
        formText(ctx, value.target.id, operation);
        traverse(ctx, value.doc.id, value.rev.id, {
          kind: "publication",
          id: value.pub.id,
          targetFolderId: value.target.folderId,
        });
        return;
      }
      case "history.restore": {
        kind("document");
        ownContent(ctx, () => readScope(ctx, resource, operation));
        const value = write(ctx, resource, operation);
        // DG-301: restoring a version is an asset Co-owner's, not its
        // Contributor's.
        if (document(ctx, resource.id).visibility !== "private")
          requireCoOwnerChange(value);
        return;
      }
      case "asset.read": {
        kind("asset");
        const asset = record(ctx, "assets", resource.id);
        requireFact(
          Array.isArray(asset.owners) &&
            asset.owners.some(
              (owner) =>
                owner.documentId === resource.documentId &&
                owner.revisionId === resource.revisionId,
            ),
          "invalid-scope",
        );
        requireFact(
          revision(
            ctx,
            resource.documentId,
            resource.revisionId,
          ).rev.assetIds.includes(asset.id),
          "invalid-scope",
        );
        readMember(
          ctx,
          {
            kind: "document",
            id: resource.documentId,
            revisionId: resource.revisionId,
          },
          operation,
        );
        requireFact(ctx.assetIds.has(asset.id), "invalid-scope");
        return;
      }
      case "asset.write":
        write(ctx, resource, operation);
        requireFact(operation.uploadValidated === true, "forbidden");
        return;
      case "export.create":
        requireFact(operation.acknowledgeUngoverned === true, "forbidden");
        readScope(ctx, resource, operation);
        return;
      case "export.download": {
        kind("export");
        const job = record(ctx, "exports", resource.id);
        requireFact(
          job.subjectId === actor.id &&
            job.status === "ready" &&
            time(job.expiresAt) &&
            now < job.expiresAt,
          "forbidden",
        );
        requireFact(
          operation.view === job.view &&
            operation.publicationId === job.publicationId &&
            operation.proposalId === job.proposalId,
          "invalid-scope",
        );
        readScope(
          ctx,
          { kind: "document", id: job.documentId, revisionId: job.revisionId },
          operation,
        );
        return;
      }
      case "event.subscribe":
        if (resource?.kind === "folder") {
          folder();
          return;
        }
        // Per-event metadata/materialization uses this exact revision; subscribing never grants future events.
        readScope(ctx, resource, operation);
        return;
      case "audit.read":
        requireFact(
          operation.view === "boundary" &&
            operation.privateDetailsExcluded === true,
          "gate-closed",
        );
        folder("folder-owner");
        return;
      case "resource.move": {
        kind("document", "folder");
        requireFact(
          operation.movePhase === "preview" || operation.movePhase === "commit",
          "invalid-scope",
        );
        requireFact(
          operation.acknowledgeExposure === undefined ||
            typeof operation.acknowledgeExposure === "boolean",
          "invalid-scope",
        );
        const destination = record(
          ctx,
          "folders",
          operation.destinationFolderId,
        );
        // The mover must be allowed to add this kind of content to the
        // destination: contributor for a document (as document.create),
        // folder-owner for a folder (as folder.create).
        access(
          ctx,
          destination.id,
          resource.kind === "folder" ? "folder-owner" : "contributor",
        );
        const moved =
          resource.kind === "document"
            ? document(ctx, resource.id)
            : record(ctx, "folders", resource.id);
        // ...and must own the moved content.
        access(
          ctx,
          resource.kind === "document" ? moved.folderId : moved.id,
          "folder-owner",
        );
        if (resource.kind === "document") notOwned(moved);
        requireFact(string(moved.version) && string(destination.version));
        // Only a Personal area's owner moves content out of that area or into
        // it from elsewhere; a co-owner cannot take it away or push content
        // into someone else's area. Moves within one area keep folder rules.
        const sourceArea = personalArea(
            ctx,
            resource.kind === "document" ? moved.folderId : moved.id,
          ),
          destinationArea = personalArea(ctx, destination.id);
        if (sourceArea !== destinationArea)
          requireFact(
            (sourceArea === null || sourceArea === actor.id) &&
              (destinationArea === null || destinationArea === actor.id),
            "forbidden",
          );
        const docs = [];
        // The shared files in the Trash that move along: those of a moved folder (DG-673), or the
        // tables of a moved document that are there on their own (DG-593).
        const trashed = [];
        // Those in a subfolder that is itself in the Trash: nothing living can use them.
        const trashedBelow = [];
        const changedFolders = [];
        let predicted = ctx;
        // The tree now and after the move, for who reads drafts: with the subfolders in the Trash
        // counted as restored, since a restored file is read by whoever reads its own folder.
        let restoredNow = ctx,
          restoredThen = ctx;
        if (resource.kind === "folder") {
          // A fixed area folder keeps its place.
          requireFact(slotOf(moved) === null, "fixed-folder");
          requireFact(
            moved.parentId !== null && moved.accessMode === "inherited",
            "gate-closed",
          );
          const subtree = collection(ctx, "subtrees")[moved.id];
          requireFact(
            subtree?.complete === true &&
              Array.isArray(subtree.folderIds) &&
              Array.isArray(subtree.documentIds) &&
              subtree.folderIds.includes(moved.id) &&
              subtree.folderIds.length <= ctx.limits.maxClosureNodes &&
              subtree.documentIds.length <= ctx.limits.maxClosureNodes,
          );
          requireFact(
            !subtree.folderIds.includes(destination.id),
            "invalid-scope",
          );
          predicted = {
            ...ctx,
            facts: {
              ...facts,
              folders: {
                ...facts.folders,
                [moved.id]: { ...moved, parentId: destination.id },
              },
            },
          };
          for (const id of subtree.folderIds) {
            const f = record(ctx, "folders", id);
            requireFact(f.accessMode === "inherited", "gate-closed");
            requireFact(
              id === moved.id || subtree.folderIds.includes(f.parentId),
            );
            access(ctx, id, "folder-owner");
            changedFolders.push([id, id]);
          }
          for (const id of subtree.documentIds) {
            const doc = document(ctx, id);
            requireFact(subtree.folderIds.includes(doc.folderId));
            docs.push(doc);
          }
          // Those in the Trash travel along as deleted subfolders do. A private one is not
          // loaded at all (`listSubtreeDocumentIds`), so one named here denies.
          const trashedIds = subtree.trashedIds ?? [];
          requireFact(
            Array.isArray(trashedIds) &&
              subtree.documentIds.length + trashedIds.length <=
                ctx.limits.maxClosureNodes,
          );
          for (const id of trashedIds) {
            const doc = record(ctx, "documents", id);
            requireFact(
              time(Date.parse(doc.deletedAt)) &&
                doc.visibility === "shared" &&
                subtree.folderIds.includes(doc.folderId),
            );
            trashed.push(doc);
          }
          // The subfolders in the Trash travel along, and a co-owner of the new place may restore
          // them there. Both lists are the loader's; without them nothing is known, so deny.
          const goneFolders = subtree.trashedFolderIds,
            goneDocuments = subtree.trashedFolderDocumentIds;
          requireFact(
            Array.isArray(goneFolders) &&
              Array.isArray(goneDocuments) &&
              new Set([...subtree.folderIds, ...goneFolders]).size ===
                subtree.folderIds.length + goneFolders.length &&
              subtree.folderIds.length + goneFolders.length <=
                ctx.limits.maxClosureNodes &&
              subtree.documentIds.length +
                trashedIds.length +
                goneDocuments.length <=
                ctx.limits.maxClosureNodes,
          );
          const restored = {};
          for (const id of goneFolders) {
            const f = record(ctx, "folders", id);
            requireFact(
              goneFolders.includes(f.parentId) ||
                (subtree.folderIds.includes(f.parentId) &&
                  time(Date.parse(f.deletedAt))),
            );
            restored[id] = { ...f, deletedAt: null };
          }
          for (const id of goneDocuments) {
            const doc = record(ctx, "documents", id);
            requireFact(
              doc.visibility === "shared" && goneFolders.includes(doc.folderId),
            );
            trashedBelow.push(doc);
          }
          const withRestored = (at, areas) => ({
            ...at,
            facts: {
              ...at.facts,
              ...areas,
              folders: { ...at.facts.folders, ...restored },
            },
          });
          restoredNow = withRestored(ctx, {});
          // A restricted one keeps its own boundary, which then lies in the area of the new place.
          const curated = publicArea(
              ctx,
              folderPrincipals(ctx, destination.id).boundaryId,
            ),
            within = (areas, area) => ({
              ...areas,
              ...Object.fromEntries(goneFolders.map((id) => [id, area])),
            });
          restoredThen = withRestored(predicted, {
            publicAreas: within(facts.publicAreas, curated),
            personalAreas: within(facts.personalAreas, destinationArea),
          });
        } else {
          docs.push(moved);
          // DG-574: its charts move with it (and a chart's table, DG-593), so
          // their unpublished drafts count as the document's own do.
          if (mayBelong(moved.kind, "table")) {
            const owned = collection(ctx, "ownedCharts")[moved.id];
            requireFact(
              Array.isArray(owned) && owned.length < ctx.limits.maxClosureNodes,
            );
            for (const id of owned) {
              const chart = document(ctx, id);
              // The table of one of its charts (DG-593) moves too.
              requireFact(
                parentOf(chart) === moved.id ||
                  (isChartTable(ctx, chart) &&
                    owned.includes(parentOf(chart)) &&
                    topmost(ctx, chart).id === moved.id),
                "invalid-scope",
              );
              docs.push(chart);
            }
            const tables = collection(ctx, "trashedTables")[moved.id];
            requireFact(
              Array.isArray(tables) &&
                new Set(tables).size === tables.length &&
                owned.length + tables.length < ctx.limits.maxClosureNodes,
            );
            for (const id of tables) {
              const table = record(ctx, "documents", id);
              requireFact(
                table.kind === "table" &&
                  time(Date.parse(table.deletedAt)) &&
                  table.visibility === "shared" &&
                  table.folderId === moved.folderId &&
                  (parentOf(table) === moved.id ||
                    (owned.includes(parentOf(table)) &&
                      isChartTable(ctx, table))),
              );
              trashed.push(table);
            }
          }
          changedFolders.push([moved.folderId, destination.id]);
        }
        // Widening (owner decision 2026-10-03, DG-73): any principal that
        // gains a role on a moved folder or document (a new reader, or a
        // reader who becomes a contributor) widens access. That is allowed
        // only with an acknowledged preview.
        const rank = (principal) => roles.indexOf(principal?.role);
        const gained = new Map();
        // A private document (a copy) is readable by its author alone in any
        // folder, so moving it gives nobody anything: no exposure to compute.
        const privateOnly =
          resource.kind === "document" && moved.visibility === "private";
        if (privateOnly) requireFact(moved.authorId === actor.id, "forbidden");
        const addGained = (before, after, everyone) => {
          for (const [key, principal] of after)
            if (
              rank(principal) >
                Math.max(rank(before.get(key)), rank(before.get(everyone))) &&
              rank(principal) > rank(gained.get(key))
            )
              gained.set(key, principal);
        };
        for (const [beforeId, afterId] of privateOnly ? [] : changedFolders) {
          const from = grantsInForce(ctx, beforeId),
            to = grantsInForce(predicted, afterId);
          // Between ordinary folders every grant on a folder counts on both sides, and a
          // document's own sharing goes with it unchanged.
          if (!from.curated && !to.curated) {
            addGained(
              folderPrincipals(ctx, beforeId).principals,
              folderPrincipals(predicted, afterId).principals,
            );
            continue;
          }
          // Into or out of Public, the Catalog or Design a grant may begin to count, and everyone
          // signed in may have read there already. What is moved is compared as a whole: a folder
          // for itself and for each living file with sharing of its own, a file with its sharing.
          const everyone = principalKey(everyoneSignedIn(ctx.facts.tenantId)),
            shared = docs.filter(
              (doc) =>
                doc.folderId === beforeId &&
                doc.visibility === "shared" &&
                parentOf(doc) === null,
            );
          for (const doc of resource.kind === "document"
            ? [moved]
            : [null, ...shared]) {
            const before = accessIn(ctx, from, doc);
            addGained(before, accessIn(predicted, to, doc), everyone);
            // Entering the area, a co-owner named on its root or a fixed folder is counted as one:
            // an administrator does own what lies there, and who is one is not known here, so the
            // mover is asked about them rather than never told.
            if (!from.curated) addGained(before, to.lowered, everyone);
          }
        }
        // Unpublished drafts of other people are never exposed: a reader
        // and a contributor are both positive read principals, but only the
        // latter can see an unpublished shared revision. No principal may
        // become a draft reader of a document whose retained history holds
        // another person's unpublished revision. The mover's own drafts may
        // be opened, once the mover has acknowledged it: that is widening,
        // even when nobody gains a role.
        let blockedRestrictedHistory = false,
          ownDraftsOpened = false;
        // Whether somebody who reads no drafts of `doc` today would after the move. Below the
        // depth limit nobody's access can be told (a living tree is not decided there at all),
        // which counts as gaining it: a draft in the Trash there blocks or asks, an empty Trash
        // does neither.
        const gainsDraftReader = (doc) => {
          const to =
            resource.kind === "document" ? destination.id : doc.folderId;
          if (tooDeep(restoredNow, doc.folderId) || tooDeep(restoredThen, to))
            return true;
          const everyone = principalKey(everyoneSignedIn(ctx.facts.tenantId)),
            gains = (ownGrants) => {
              const before = draftReaders(
                restoredNow,
                doc,
                doc.folderId,
                ownGrants,
              );
              return (
                !before.has(everyone) &&
                [...draftReaders(restoredThen, doc, to, ownGrants)].some(
                  (key) => !before.has(key),
                )
              );
            };
          // A chart's table in the Trash may come back with the chart, whose sharing it has, or
          // alone, without any (`document.restore`): neither may open it.
          return (
            gains(true) ||
            (doc.deletedAt != null && isChartTable(ctx, doc) && gains(false))
          );
        };
        // `authors`: who wrote the unpublished shared revisions of `doc`.
        const weighDrafts = (doc, authors) => {
          if (authors.length === 0 || !gainsDraftReader(doc)) return;
          if (authors.some((id) => id !== actor.id))
            blockedRestrictedHistory = true;
          if (authors.includes(actor.id)) ownDraftsOpened = true;
        };
        const retainedHistory = (doc) => {
          const history = collection(ctx, "history")[doc.id];
          requireFact(
            Array.isArray(history) &&
              history.length > 0 &&
              history.length <= ctx.limits.maxClosureNodes &&
              history.includes(doc.headRevisionId),
          );
          return history;
        };
        // A restored file is read by whoever reads its folder then, so a draft in the Trash is
        // held to the same rule. What it uses is not followed: nobody reads it
        // now, and `document.restore` proves its sources and audience in the new place.
        for (const doc of [...trashed, ...trashedBelow]) {
          const published = new Set(
            Object.values(collection(ctx, "publications"))
              .filter(
                (pub) =>
                  pub.documentId === doc.id &&
                  pub.revisionDocumentId === doc.id,
              )
              .map((pub) => pub.revisionId),
          );
          weighDrafts(
            doc,
            retainedHistory(doc).flatMap((id) => {
              const rev = record(ctx, "revisions", id);
              requireFact(rev.documentId === doc.id && string(rev.actorId));
              return published.has(id) ? [] : [rev.actorId];
            }),
          );
        }
        // A living file may use one that is in the Trash and moves with it: the access to it
        // is checked as for a living one. One that stays behind denies, as before.
        const closure =
          trashed.length === 0
            ? ctx
            : {
                ...ctx,
                facts: {
                  ...facts,
                  documents: {
                    ...facts.documents,
                    ...Object.fromEntries(
                      trashed.map((doc) => [
                        doc.id,
                        { ...doc, deletedAt: null },
                      ]),
                    ),
                  },
                },
              };
        for (const doc of docs) {
          requireFact(
            doc.visibility === "shared" || doc.visibility === "private",
            "gate-closed",
          );
          const history = retainedHistory(doc);
          if (doc.visibility === "shared")
            weighDrafts(
              doc,
              history
                .filter((id) => publishedFor(ctx, doc.id, id) === null)
                .map((id) => revision(ctx, doc.id, id).rev.actorId),
            );
          for (const id of history) traverse(closure, doc.id, id);
          const retained = collection(ctx, "publicationHistory")[doc.id];
          requireFact(
            Array.isArray(retained) &&
              retained.length <= ctx.limits.maxClosureNodes &&
              new Set(retained).size === retained.length &&
              (doc.publicationId === null ||
                retained.includes(doc.publicationId)),
          );
          for (const id of retained) {
            const selected = publication(closure, id);
            requireFact(selected.target.id === doc.id, "invalid-scope");
            traverse(closure, selected.doc.id, selected.rev.id, {
              kind: "publication",
              id: selected.pub.id,
              targetFolderId: selected.target.folderId,
            });
          }
        }
        // A blocked move opens nothing, so there is nothing to ask.
        const opensDrafts = ownDraftsOpened && !blockedRestrictedHistory;
        const broadensAccess = gained.size > 0 || opensDrafts;
        if (operation.movePhase === "commit") {
          const preview = operation.preview;
          requireFact(
            preview &&
              preview.actorId === actor.id &&
              preview.policyVersion === facts.policyVersion &&
              preview.resourceId === moved.id &&
              preview.resourceKind === resource.kind &&
              preview.resourceVersion === moved.version &&
              preview.destinationFolderId === destination.id &&
              preview.destinationVersion === destination.version &&
              preview.complete === true &&
              time(preview.expiresAt) &&
              now < preview.expiresAt,
            "stale-base",
          );
          // Reached only by a caller who owns the moved content and may add
          // to the destination, after every other check: what these two
          // codes reveal, that caller can already read (see managed-policy).
          requireFact(!blockedRestrictedHistory, "exposure-blocked");
          requireFact(
            !broadensAccess || operation.acknowledgeExposure === true,
            "exposure-unacknowledged",
          );
        }
        exposure = {
          broadensAccess,
          blockedRestrictedHistory,
          // Somebody comes to read unpublished drafts of the mover.
          opensDrafts,
          // Exact principals and roles gained, canonically ordered. The
          // service binds them into the preview proof; the MovePreview
          // schema has no field for them.
          gained: [...gained]
            .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
            .map(([, principal]) => ({
              type: principal.type,
              objectId: principal.objectId,
              role: principal.role,
            })),
        };
        return;
      }
      case "component.write":
        write(ctx, resource, operation);
        requireFact(
          Array.isArray(operation.targets) &&
            Array.isArray(operation.references) &&
            operation.targets.length <= ctx.limits.maxClosureNodes &&
            operation.references.length <= ctx.limits.maxClosureNodes,
        );
        for (const target of operation.targets) write(ctx, target, operation);
        for (const reference of operation.references) readScope(ctx, reference);
        return;
      case "spec.evaluate":
        requireFact(
          operation.callerTextOnly === true &&
            Number.isSafeInteger(operation.byteLength) &&
            operation.byteLength >= 0 &&
            operation.byteLength <= ctx.limits.maxClosureBytes &&
            Array.isArray(operation.references) &&
            operation.references.length <= ctx.limits.maxClosureNodes,
          "invalid-scope",
        );
        ctx.bytes = operation.byteLength;
        for (const reference of operation.references) readScope(ctx, reference);
        return;
      default:
        throw new Denial("forbidden");
    }
  });
  if (decision.allowed && unavailableParts)
    return { ...decision, unavailableParts };
  return decision.allowed && exposure ? { ...decision, exposure } : decision;
}
const TARGETED_ADMINISTRATION = new Set([
  "admin.user.read",
  "admin.user.suspend",
  "admin.user.unsuspend",
  "admin.session.revoke",
  "admin.role.manage",
  "admin.user.invite",
  "admin.user.uninvite",
  "admin.user.invitation-email",
  "admin.user.answers.erase",
]);
/**
 * Administration decisions (owner decisions 2026-10-04) over
 * service-loaded facts (`loadAdministrationFacts`): the authenticated actor,
 * `facts.administrator` (the same actor-bound evidence as root bootstrap and
 * orphan recovery) and `facts.administration`
 * `{groupConfigured,target,remainingAdministrators}`, where `target` is
 * `{id,tenantId,status,eligibility,administrator:{group,atlas}}` from stored
 * evidence only. Targeted actions name `operation.subjectId`.
 *
 * Denial codes: `gate-closed` (no administrator evidence) and `forbidden`
 * (evidence not bound to this actor) for non-administrators, which services
 * answer exactly like an unknown resource; `not-found` (no such person);
 * `self-action` (suspending, granting, inviting or cancelling the
 * invitation of oneself; emailing oneself the invitation is a test and
 * allowed), `state-conflict` (already suspended / not suspended, already
 * invited / not invited, emailing someone else without an active
 * invitation or suspended), `target-ineligible` (grant to a
 * suspended or not last-known-eligible person), `group-administrator`
 * (removing administrator status that comes from the company group) and
 * `last-administrator` (removing the last effective administrator while no
 * administrator group is configured). An allowed grant of an existing grant,
 * or removal of a grant that does not exist, changes nothing.
 */
export function evaluateAdministration({
  actor,
  action,
  facts,
  operation = {},
  now,
} = {}) {
  return guarded(facts, () => {
    requireFact(ADMINISTRATION_ACTIONS.includes(action), "forbidden");
    const ctx = context(facts, actor, now, true, false);
    administrator(ctx);
    const admin = facts.administration;
    requireFact(
      facts.complete?.administration === true &&
        admin &&
        typeof admin === "object" &&
        typeof admin.groupConfigured === "boolean",
    );
    if (!TARGETED_ADMINISTRATION.has(action)) {
      requireFact(operation.subjectId === undefined, "invalid-scope");
      return;
    }
    requireFact(string(operation.subjectId), "invalid-scope");
    const target = admin.target;
    requireFact(target !== null && target !== undefined, "not-found");
    requireFact(
      target.id === operation.subjectId &&
        target.tenantId === facts.tenantId &&
        ["active", "suspended"].includes(target.status) &&
        ["eligible", "ineligible", "unknown"].includes(target.eligibility) &&
        typeof target.administrator?.group === "boolean" &&
        typeof target.administrator?.atlas === "boolean" &&
        (target.invited === undefined || typeof target.invited === "boolean"),
      "invalid-scope",
    );
    switch (action) {
      // DG-130: an invitation is for a colleague who is active and not
      // already invited; only an active invitation can be cancelled.
      case "admin.user.invite":
        requireFact(typeof target.invited === "boolean", "invalid-scope");
        requireFact(target.id !== actor.id, "self-action");
        requireFact(
          target.status === "active" && target.invited === false,
          "state-conflict",
        );
        return;
      // The invitation email goes to an active colleague who holds an active
      // invitation, or (owner request 2026-10-12) to the administrator
      // themselves as a test, so they see what colleagues receive.
      case "admin.user.invitation-email":
        requireFact(typeof target.invited === "boolean", "invalid-scope");
        if (target.id === actor.id) return;
        requireFact(
          target.status === "active" && target.invited === true,
          "state-conflict",
        );
        return;
      case "admin.user.uninvite":
        requireFact(typeof target.invited === "boolean", "invalid-scope");
        // Like inviting or suspending oneself: an administrator never ends
        // their own access through their own administration authority.
        requireFact(target.id !== actor.id, "self-action");
        requireFact(target.invited === true, "state-conflict");
        return;
      // DG-615 (milestone 4): erasing answers reaches any person of the
      // workspace, oneself included (one's own answers one may erase
      // anyway), suspended or not.
      case "admin.user.read":
      case "admin.session.revoke":
      case "admin.user.answers.erase":
        return;
      case "admin.user.suspend":
        requireFact(target.id !== actor.id, "self-action");
        requireFact(target.status === "active", "state-conflict");
        return;
      case "admin.user.unsuspend":
        requireFact(target.status === "suspended", "state-conflict");
        return;
      case "admin.role.manage": {
        requireFact(typeof operation.granted === "boolean", "invalid-scope");
        if (operation.granted) {
          if (target.administrator.atlas) return;
          // Colleagues only: an administrator cannot extend their own
          // authority (for example make group-based authority permanent).
          requireFact(target.id !== actor.id, "self-action");
          requireFact(
            target.status === "active" && target.eligibility === "eligible",
            "target-ineligible",
          );
          return;
        }
        if (!target.administrator.atlas) {
          requireFact(!target.administrator.group, "group-administrator");
          return;
        }
        if (!admin.groupConfigured)
          requireFact(
            Number.isSafeInteger(admin.remainingAdministrators) &&
              admin.remainingAdministrators >= 1,
            "last-administrator",
          );
        return;
      }
      default:
        throw new Denial("forbidden");
    }
  });
}
