import { randomUUID } from "node:crypto";
import { StoreError } from "./store-errors.mjs";
import { canSendMail, mailOf, senderFor, sendThroughMail } from "./mail.mjs";
import { directorySignInRequired, IdentityError } from "./identity-errors.mjs";
import {
  requireUuid,
  closedInput,
  createGroupAdministratorEvidence,
  createAdministratorAuthority,
  bindAdministratorEvidence,
  loadAdministrationFacts,
  touchesPublicArea,
} from "./facts.mjs";
import {
  EVERYONE_SIGNED_IN,
  evaluatePolicy,
  evaluateAdministration,
  authorizeFolderManager,
  authorizeOwnerChange,
  authorizeAssetSharing,
  effectiveDocumentAccess,
  effectiveFolderAccess,
  principalReadsDocument,
  inheritedFolderGrants,
  curatedBoundary,
  folderGeneralAccess,
  documentGeneralAccess,
  applyGeneralAccess,
} from "./policy.mjs";

/** Display name of the built-in grant principal (contract `PrincipalDisplay`). */
export const EVERYONE_SIGNED_IN_NAME = "Everyone signed in to Atlas";
import {
  createServiceContext,
  commandAudit,
  validateRequest,
  requireDecision,
} from "./service-context.mjs";
import { ownedRefusal } from "./owned-charts.mjs";
import * as tags from "./preconditions.mjs";
import {
  PRINCIPAL_SEARCH,
  createPrincipalSearchLimit,
  principalQuery,
} from "./principal-search.mjs";
import {
  validateManagedModel,
  projectPrincipalDisplay,
  projectAuthoringDocument,
} from "./projections.mjs";
import { assetShareEmail, shareEmail } from "./atlas-email.mjs";
import { computeLockout } from "./move-lockout.mjs";
import {
  lockDocument,
  ownedChartsOf,
  reownOwned,
} from "./owned-chart-cascade.mjs";
import { createInvitationEmailLimit } from "./invitation-email.mjs";
import { trashFolderTree } from "./folder-trash.mjs";
import { createEmailKeys, unsent } from "./email-keys.mjs";
import { FOLDER_CREATE_OPERATION, createRequestKeys } from "./request-keys.mjs";
import { folderProduct, folderProfile } from "./profile-checks.mjs";
import { profileOf } from "./project-release.mjs";
import {
  DESIGN_AREA_CHILDREN,
  DESIGN_ROOT_SLOT,
  designSlot,
} from "./area-slots.mjs";
import {
  documentFields,
  itemTimes,
  ownerField,
  withOwner,
} from "./item-fields.mjs";

export function folderDto(row, facts, actor, now) {
  const parentId =
    row.parentId === null ||
    !evaluatePolicy({
      facts,
      actor,
      now,
      action: "folder.read",
      resource: { kind: "folder", id: row.parentId },
    }).allowed
      ? null
      : row.parentId;
  const dto = {
    id: row.id,
    parentId,
    name: row.name,
    accessMode: row.accessMode,
    ownerIds: [...row.ownerIds],
    policyRevision: String(row.version),
    // A fixed area folder (DG-126) names its slot; every other folder omits it.
    ...(typeof row.slot === "string" ? { slot: row.slot } : {}),
    ...itemTimes(row),
    ...ownerField(row.ownerIds[0], row.owner, facts),
  };
  validateManagedModel("Folder", dto);
  return dto;
}
/**
 * DG-319: adds `tags` (only when there are some) to each DTO of `dtos`, in
 * place, with one read for all of them; `kind` is "folder" or "document"
 * (`idOf` picks the id, by default `id`). The caller has authorized every
 * item already: tags are shown to whoever may read the item. Falsy entries
 * are skipped; returns `dtos`.
 */
export async function attachTags(tx, kind, dtos, idOf = (d) => d.id) {
  const list = dtos.filter(Boolean);
  if (!list.length || !tx.tags) return dtos;
  const ids = [...new Set(list.map(idOf))];
  const tags = await (kind === "folder"
    ? tx.tags.folderTags(ids)
    : tx.tags.documentTags(ids));
  placeTags(list, tags, idOf);
  return dtos;
}
// Each DTO of `list` gets its labels from `tags` (`{ [id]: [label, ...] }`).
function placeTags(list, tags, idOf = (d) => d.id) {
  for (const dto of list) {
    const found = tags[idOf(dto)];
    if (found?.length) dto.tags = found;
    else delete dto.tags;
  }
}
/** `attachProfiles` (below) for one DTO; returns it. */
export async function withProfile(tx, actor, dto) {
  return (await attachProfiles(tx, actor, [dto]))[0];
}
/**
 * Adds `profile` (RS-23 contract §3, DG-260) to each Folder DTO of `dtos`
 * whose folder is a project folder, in place, with one read for all of
 * them; returns `dtos`. The profile comes from the project file's current
 * publication, else its head, and only when the caller may read that text:
 * a shared file (its folder's readers read it), or the caller's own private
 * draft. A folder whose project file is someone else's private draft shows
 * no profile. Falsy entries are skipped.
 */
export async function attachProfiles(tx, actor, dtos) {
  const list = dtos.filter(Boolean);
  const ids = [...new Set(list.map((d) => d.id))];
  // DG-337: the tags and both profile kinds in one read when the
  // repositories offer it.
  const merged =
    list.length > 0 &&
    tx.tags &&
    tx.products &&
    typeof tx.projects?.profilesAndFolderTags === "function"
      ? await tx.projects.profilesAndFolderTags(ids)
      : null;
  // DG-319: every listed or read folder carries its tags.
  if (merged) placeTags(list, merged.tags);
  else await attachTags(tx, "folder", list);
  if (!list.length || !tx.projects) return dtos;
  // DG-256: a product folder carries `profile` (kind product) and
  // `product` (RS-22 contract §5) from its product file the same way.
  // DG-337: both kinds in one read when the repository offers it.
  const byKind =
    merged ??
    (tx.products && typeof tx.projects.profilesByKind === "function"
      ? await tx.projects.profilesByKind(ids)
      : null);
  for (const [kind, repo] of [
    ["project", tx.projects],
    ["product", tx.products],
  ]) {
    if (!repo) continue;
    const files = new Map(
      (byKind?.[kind] ?? (await repo.profilesOf(ids))).map((file) => [
        file.folderId,
        file,
      ]),
    );
    for (const dto of list) {
      const file = files.get(dto.id);
      if (
        !file ||
        (file.visibility !== "shared" && file.ownerId !== (actor?.id ?? null))
      )
        continue;
      dto.profile = folderProfile(kind, file.documentId, file.text);
      if (kind === "product")
        dto.product = folderProduct(file.documentId, file.text);
      validateManagedModel("Folder", dto);
    }
  }
  return dtos;
}
/**
 * CreateFolder without `owners` inside the caller's own Personal tree: the
 * caller is the only owner, and a folder-owner grant for the caller is added
 * unless the request already has one. Any other grant for the caller stays
 * and then fails the usual selection checks (400).
 */
function personalDefaultOwners(input, actor, tenantId) {
  const caller = {
    type: "user",
    tenantId,
    objectId: requireUuid(actor.objectId),
  };
  const hasOwnerGrant = input.grants.some(
    (g) =>
      g.role === "folder-owner" &&
      g.principal.type === "user" &&
      g.principal.tenantId === tenantId &&
      g.principal.objectId === actor.objectId,
  );
  // CreateFolder allows at most 1,000 grants, including the added one.
  if (!hasOwnerGrant && input.grants.length >= 1000)
    throw new StoreError("invalid-input");
  return {
    ...input,
    owners: [caller],
    grants: hasOwnerGrant
      ? input.grants
      : [...input.grants, { principal: { ...caller }, role: "folder-owner" }],
  };
}
export function authoringDto(row, facts = null) {
  return projectAuthoringDocument(documentFields(row, facts));
}
function fresh(e, selection, tenantId, now) {
  if (
    !e ||
    e.tenantId !== tenantId ||
    e.objectId !== selection.objectId ||
    selection.tenantId !== tenantId ||
    e.complete !== true ||
    e.revoked === true ||
    !Number.isFinite(e.verifiedAt) ||
    e.verifiedAt > now ||
    !Number.isFinite(e.expiresAt) ||
    now >= e.expiresAt ||
    typeof e.displayName !== "string" ||
    !e.displayName.length
  )
    throw new StoreError("not-found");
  if (
    selection.type === "user" &&
    (e.eligible !== true ||
      !Array.isArray(e.groupIds) ||
      typeof e.identityVersion !== "string")
  )
    throw new StoreError("not-found");
}
/**
 * The directory evidence an authenticated actor carries, without its
 * session fields, in the shape `directory.inspect` answers with.
 */
function actorEvidence(actor) {
  return {
    ...(actor.eligibilityBasis === "invitation"
      ? { eligibilityBasis: "invitation" }
      : {}),
    tenantId: actor.tenantId,
    objectId: actor.objectId,
    displayName: actor.displayName,
    groupIds: Array.isArray(actor.groupIds) ? [...actor.groupIds] : undefined,
    eligible: actor.eligible,
    complete: actor.complete,
    identityVersion: actor.identityVersion,
    verifiedAt: actor.verifiedAt,
    expiresAt: actor.expiresAt,
  };
}
/** Distinct audit actions for G-RESTRICTED-ADMIN operations. */
export const ADMINISTRATOR_AUDIT_ACTIONS = Object.freeze({
  rootCreate: "admin.folder.root.create",
  ownerRecovery: "admin.folder.owner.recover",
});
// Proof that a recorded owner is no longer eligible is used only within the
// recovery operation that requested it.
const INELIGIBILITY_EVIDENCE_MS = 60000;
/**
 * A directory inspection that could not finish: the same `unavailable` as
 * always, with a cause saying why for the request-failed log (DG-61):
 * `deadline-exceeded`, `inspection-halted`, `worker-failed` (the directory
 * call failed; its error is the next cause) or `evidence-invalid`.
 */
const inspectionFailure = (code, cause) =>
  new StoreError("unavailable", {
    cause: { name: "DirectoryInspection", code, cause },
  });
/**
 * Separation of duties for orphan handover: a stored Atlas suspension
 * (`tx.administration.standing` entry) makes an owner stand aside only for
 * administrators other than the one who suspended them. Otherwise one
 * administrator could suspend a folder's owners and hand the folder to
 * someone of their choosing; the suspending administrator needs the
 * directory's answer, like for an owner who is not suspended.
 */
function suspendedByAnother(stored, administratorId) {
  return (
    stored?.standing === "suspended" &&
    typeof stored.suspendedBy === "string" &&
    stored.suspendedBy !== administratorId
  );
}
function auditText(value) {
  if (
    typeof value !== "string" ||
    !value.isWellFormed() ||
    [...value].some((ch) => ch.codePointAt(0) < 32 || ch.codePointAt(0) === 127)
  )
    throw new StoreError("invalid-input");
  return value;
}
/** Audit action of a Personal root's one-time provisioning. */
export const PERSONAL_ROOT_AUDIT_ACTION = "folder.personal.create";
/** Audit action of an empty folder's deletion (DELETE /api/v1/folders/{id}). */
export const FOLDER_DELETE_AUDIT_ACTION = "folder.delete";
/** Audit action of a folder rename (PATCH /api/v1/folders/{id}). */
export const FOLDER_RENAME_AUDIT_ACTION = "folder.rename";
/** Audit action of sharing emails (POST /api/v1/folders/{id}/grants/email). */
export const SHARE_EMAIL_AUDIT_ACTION = "folder.share-email";
/** DG-301: audit action of a change to one document's own sharing. */
export const ASSET_SHARE_AUDIT_ACTION = "document.share";
/** DG-301: audit action of sharing emails for one document. */
export const ASSET_SHARE_EMAIL_AUDIT_ACTION = "document.share-email";
/** DG-301: what the asset sharing email calls a document of each kind. */
/**
 * DG-301: an asset grant travels on the wire as a folder `Grant` (the same
 * sharing dialog), where `folder-owner` means Co-owner of that one asset.
 */
const ASSET_ROLE_IN = Object.freeze({
  reader: "reader",
  contributor: "contributor",
  "folder-owner": "co-owner",
});
const ASSET_ROLE_OUT = Object.freeze({
  reader: "reader",
  contributor: "contributor",
  "co-owner": "folder-owner",
});
const ASSET_EMAIL_NOUNS = Object.freeze({
  diagram: "diagram",
  component: "component",
  doc: "document",
});
// Directory `sendMail` outcomes other than `sent` (directory.mjs); after
// `unavailable` or `uncertain` the rest of a batch is not attempted.
const MAIL_OUTCOMES = new Set([
  "unknown",
  "ineligible",
  "no-address",
  "refused",
  "unavailable",
  "uncertain",
]);
const MAIL_OUTAGES = new Set(["unavailable", "uncertain", "invalid"]);
/** Audit action of the Public root's one-time provisioning (DG-126). */
export const PUBLIC_ROOT_AUDIT_ACTION = "folder.public.create";
/** Audit action of the Catalog root's provisioning (DG-299). */
export const CATALOG_ROOT_AUDIT_ACTION = "folder.catalog.create";
/** Audit action of the Design root's provisioning (DG-320). */
export const DESIGN_ROOT_AUDIT_ACTION = "folder.design.create";
/**
 * Audit actions of an area's fixed children (DG-126): one created empty, or
 * a deployment's starter folder adopted into the Public area.
 */
export const AREA_CHILD_AUDIT_ACTIONS = Object.freeze({
  create: "folder.area.create",
  adopt: "folder.area.adopt",
});
/**
 * The fixed children of the Public root, by slot, in the area's order
 * (DG-298, owner decision 2026-11-01: Products, Assets, Projects, Templates,
 * Examples; the database holds the same names and keeps one child per slot).
 * DG-299 (migration 064): the former Catalog section is the root of its own
 * Catalog area (`ensureCatalogArea`), which has no fixed children. Migration 063 created
 * Assets and made the former Diagrams, Documents and Components sections
 * ordinary folders below it. A Personal root has none (DG-297, owner
 * decision 2026-11-01): migration 059 made the former Personal Diagrams,
 * Documents, Components and Catalog folders ordinary folders.
 */
export const PUBLIC_AREA_CHILDREN = Object.freeze({
  // DG-256: Products (migration 056 creates it).
  "public-products": "Products",
  // DG-298: Assets (migration 063 creates it).
  "public-assets": "Assets",
  // DG-260: Projects (migration 047 creates it).
  "public-projects": "Projects",
  "public-templates": "Templates",
  "public-examples": "Examples",
});
/**
 * The starter content groups (DG-109) and the Public slot each one fills.
 * DG-298: the starter components fill Public › Assets (a deployment seeded
 * before keeps its recorded folder, now Public › Assets › Components); a
 * recorded top-level starter Components folder is never adopted, since its
 * name is not the section's. DG-263: the `projects` group (the Atlas
 * project) fills Public › Projects and, DG-259, the `products` group (the
 * pack's starter products) Public › Products; the starter content marker
 * records no folder for either, so `adoptStarterFolders` never adopts one
 * there.
 */
export const STARTER_GROUP_SLOTS = Object.freeze({
  components: "public-assets",
  templates: "public-templates",
  examples: "public-examples",
  projects: "public-projects",
  products: "public-products",
});
function ownerGrant(c, actor) {
  return {
    id: randomUUID(),
    role: "folder-owner",
    principal: {
      tenantId: c.settings.tenantId,
      type: "user",
      objectId: actor.objectId,
    },
  };
}
function areaRootResult(c, row, created, children) {
  return {
    // A root has no parent, so the projection evaluates no policy.
    value: folderDto(row, null, null, null),
    etag: tags.aggregateEtag({
      tenantId: c.settings.tenantId,
      kind: "folder",
      id: row.id,
      version: row.version,
    }),
    created,
    ...(children ? { children } : {}),
  };
}
/** The existing fixed children of `root` as `{[slot]: Folder}`, or null when one is missing. */
async function presentChildren(c, tx, actor, state, root, names) {
  const present = await tx.folders.slotChildren(root.id),
    slots = Object.keys(names);
  if (!slots.every((slot) => present[slot])) return null;
  const resource = { kind: "folder", id: root.id },
    facts = await c.load(tx, actor, state, "folder.read", resource);
  c.decide(facts, actor, state.now, "folder.read", resource);
  return Object.fromEntries(
    slots.map((slot) => [
      slot,
      folderDto(present[slot], facts, actor, state.now),
    ]),
  );
}
/**
 * Creates the fixed children of `root` that are missing, in the caller's
 * exclusive policy transaction: each is `folder.create` on the root with its
 * slot, inheriting, with the actor as its only owner and no further grant
 * (the root carries the readers). A concurrent provisioning loses to the
 * database's one-child-per-slot rule and returns the winner's child.
 * Returns `{children: {[slot]: Folder}, created: string[]}`, `created` the
 * slots of the children this transaction inserted.
 */
async function ensureFixedChildren(c, tx, actor, state, root, names, audit) {
  const resource = { kind: "folder", id: root.id },
    present = await tx.folders.slotChildren(root.id),
    children = {};
  let facts = null;
  const created = [];
  for (const [slot, name] of Object.entries(names)) {
    let row = present[slot];
    if (!row) {
      const grants = [ownerGrant(c, actor)],
        operation = {
          accessMode: "inherited",
          ownerIds: [actor.id],
          grants,
          slot,
        };
      facts = await c.load(
        tx,
        actor,
        state,
        "folder.create",
        resource,
        operation,
      );
      c.decide(facts, actor, state.now, "folder.create", resource, operation);
      const result = await tx.folders.createSlotChild({
        parentId: root.id,
        slot,
        name,
        ownerId: actor.id,
        grants,
        tenantId: c.settings.tenantId,
        audit: {
          ...audit,
          action: AREA_CHILD_AUDIT_ACTIONS.create,
          details: { slot },
        },
        // DG-320: a Design section's owner of record is the provisioning
        // administrator, never a design owner (policy.mjs folderPrincipals).
        provisioned: designSlot(slot),
      });
      row = result.value;
      if (result.created) created.push(slot);
    }
    if (!facts) {
      facts = await c.load(tx, actor, state, "folder.read", resource);
      c.decide(facts, actor, state.now, "folder.read", resource);
    }
    children[slot] = folderDto(row, facts, actor, state.now);
  }
  return { children, created };
}
/**
 * The actor's Personal root, inside the caller's exclusive policy
 * transaction: evaluates `folder.create` on `{kind:'personal-root'}` with the
 * actor as sole owner and inserts under the unique owner column, so
 * concurrent first requests create exactly one root with exactly one
 * `folder.personal.create` audit row and one epoch advance; the others
 * return that root. Returns `{value: row, created}`.
 */
async function createPersonalRoot(c, tx, actor, state, audit) {
  const current = await tx.folders.personalRoot(actor.id);
  if (current) return { value: current, created: false };
  const resource = { kind: "personal-root" },
    grants = [ownerGrant(c, actor)],
    operation = { accessMode: "restricted", ownerIds: [actor.id], grants };
  const facts = await c.load(
    tx,
    actor,
    state,
    "folder.create",
    resource,
    operation,
  );
  c.decide(facts, actor, state.now, "folder.create", resource, operation);
  const { value, created } = await tx.folders.createPersonalRoot({
    ownerId: actor.id,
    grants,
    tenantId: c.settings.tenantId,
    audit: { ...audit, details: { kind: "personal-root" } },
  });
  if (!value) throw new StoreError("unavailable");
  return { value, created };
}
/**
 * The actor's own Personal root (DG-75 owner decision, batch 5), provisioned
 * lazily and idempotently on first need. A read transaction answers an
 * existing root without writing. Otherwise one exclusive policy transaction
 * rechecks the session (a read-only grace session is refused, nothing is
 * written) and provisions the root (`createPersonalRoot`). Nobody can
 * provision someone else's area, and administrator evidence is never
 * consulted. Returns `{value:Folder,etag,created}`.
 */
export async function ensurePersonalRoot(c, args) {
  closedInput(args, ["actor", "requestId"]);
  const { actor, requestId } = args;
  const audit = commandAudit(actor, PERSONAL_ROOT_AUDIT_ACTION, requestId);
  const existing = await c.store.read(async (tx) => {
    await c.authenticate(tx, actor);
    return tx.folders.personalRoot(requireUuid(actor.id));
  });
  if (existing) return areaRootResult(c, existing, false);
  return c.store.transaction(
    async (tx) => {
      const state = await c.authenticate(tx, actor);
      const { value, created } = await createPersonalRoot(
        c,
        tx,
        actor,
        state,
        audit,
      );
      return areaRootResult(c, value, created);
    },
    { policyMutation: true },
  );
}
/**
 * The actor's Personal area (DG-126): the root of `ensurePersonalRoot`,
 * provisioned lazily and idempotently. Free-form since DG-297 (owner
 * decision 2026-11-01): a new area has no children, and nothing at the root
 * is ever sorted into a folder by kind; the person arranges it. Returns
 * `{value:Folder,etag,created}`.
 */
export const ensurePersonalArea = (c, args) => ensurePersonalRoot(c, args);
/**
 * Adopts a deployment's starter folders (DG-109: the top-level team folders
 * Templates and Examples that the starter content run recorded, readable by
 * everyone signed in; DG-298: never Components, whose section is gone) as
 * the matching fixed children of the Public root, so their published starters move with them (owner decision
 * 2026-10-10, DG-126). Only a recorded folder that still has exactly that
 * shape and the fixed name is adopted, by an administrator whose evidence
 * the caller checked in this transaction; anything else stays where it is
 * and the fixed child is created empty instead. The folder keeps its id,
 * owners, grants and documents; one `folder.area.adopt` audit row per
 * adoption.
 */
async function adoptStarterFolders(c, tx, actor, root, audit) {
  const marker = await tx.starterContent.get({
    tenantId: c.settings.tenantId,
  });
  if (!marker) return;
  const present = await tx.folders.slotChildren(root.id);
  for (const [group, slot] of Object.entries(STARTER_GROUP_SLOTS)) {
    const id = marker.folderIds[group];
    if (typeof id !== "string" || present[slot]) continue;
    const row = await tx.folders.get(id, { lock: true }).catch((error) => {
      if (error?.code === "not-found") return null;
      throw error;
    });
    if (
      !row ||
      row.parentId !== null ||
      row.slot !== null ||
      row.personalOwnerId !== null ||
      row.name !== PUBLIC_AREA_CHILDREN[slot]
    )
      continue;
    const grants = await tx.grants.list(id);
    if (
      !grants.some(
        (g) =>
          g.principalType === EVERYONE_SIGNED_IN &&
          g.objectId === c.settings.tenantId &&
          g.role === "reader",
      )
    )
      continue;
    await tx.folders.adoptSlotChild({
      id,
      expectedVersion: row.version,
      parentId: root.id,
      slot,
      audit: {
        ...audit,
        action: AREA_CHILD_AUDIT_ACTIONS.adopt,
        details: { slot, from: "starter-content" },
      },
    });
  }
}
/**
 * The Public area (owner decision 2026-10-10, DG-126): one restricted root
 * named Public, readable by everyone signed in, with the fixed children
 * Products, Assets, Projects, Templates and Examples (DG-298; the Catalog
 * is its own area since DG-299, `ensureCatalogArea`).
 * A complete area is answered from one read transaction for anyone who may
 * read it. Otherwise only an administrator provisions what is missing, in one
 * exclusive policy transaction: the root through `folder.create` on
 * `{kind:'public-root'}`
 * with the administrator as its owner (`folder.public.create`, exactly once
 * under the database's single-root rule), then the starter folders of DG-109
 * adopted as children (`adoptStarterFolders`), then the remaining children
 * created empty. Anyone else is refused (`forbidden`, decided in the read
 * transaction, so a read-only grace session is refused the same way) and
 * nothing is written; an administrator in grace is refused
 * `session-read-only` while the area is missing. Returns
 * `{value:Folder,etag,created,children:{[slot]:Folder}}`.
 */
export async function ensurePublicArea(c, administrators, args) {
  closedInput(args, ["actor", "requestId"]);
  const { actor, requestId } = args;
  const existing = await c.store.read(async (tx) => {
    const state = await c.authenticate(tx, actor);
    const root = await tx.folders.publicRoot();
    const children =
      root &&
      (await presentChildren(c, tx, actor, state, root, PUBLIC_AREA_CHILDREN));
    if (children) return areaRootResult(c, root, false, children);
    // Missing or incomplete. Only an administrator may provision it, so
    // anyone else is refused here, before any write transaction: a read-only
    // grace session gets `forbidden` for an area it could never provision,
    // not `session-read-only`. The write below rechecks the evidence.
    if (!(await administrators.evidence(tx, { actor, now: state.now })))
      throw new StoreError("forbidden");
    return null;
  });
  if (existing) return existing;
  const audit = commandAudit(actor, PUBLIC_ROOT_AUDIT_ACTION, requestId);
  return c.store.transaction(
    async (tx) => {
      const state = await c.authenticate(tx, actor);
      const administrator = await administrators.evidence(tx, {
        actor,
        now: state.now,
      });
      if (!administrator) throw new StoreError("forbidden");
      let root = await tx.folders.publicRoot(),
        created = false;
      if (!root) {
        const resource = { kind: "public-root" },
          grants = [
            ownerGrant(c, actor),
            {
              id: randomUUID(),
              role: "reader",
              principal: {
                tenantId: c.settings.tenantId,
                type: EVERYONE_SIGNED_IN,
                objectId: c.settings.tenantId,
              },
            },
          ],
          operation = {
            accessMode: "restricted",
            ownerIds: [actor.id],
            grants,
          };
        const facts = bindAdministratorEvidence(
            await c.load(
              tx,
              actor,
              state,
              "folder.create",
              resource,
              operation,
            ),
            { action: "folder.create", evidence: administrator },
          ),
          decision = evaluatePolicy({
            facts,
            actor,
            now: state.now,
            action: "folder.create",
            resource,
            operation,
          });
        // No hidden resource is involved, so refusal is an explicit 403.
        if (["gate-closed", "forbidden"].includes(decision.code))
          throw new StoreError("forbidden");
        requireDecision(decision);
        const result = await tx.folders.createPublicRoot({
          ownerId: actor.id,
          grants,
          tenantId: c.settings.tenantId,
          audit: {
            ...audit,
            details: { kind: "public-root", authority: administrator.source },
          },
        });
        if (!result.value) throw new StoreError("unavailable");
        root = result.value;
        created = result.created;
      }
      await adoptStarterFolders(c, tx, actor, root, audit);
      const { children } = await ensureFixedChildren(
        c,
        tx,
        actor,
        state,
        root,
        PUBLIC_AREA_CHILDREN,
        audit,
      );
      return areaRootResult(c, root, created, children);
    },
    { policyMutation: true },
  );
}
/**
 * The Catalog area (DG-299, owner decision 2026-11-01): one restricted root
 * named Catalog beside Public, readable by everyone signed in and curated
 * like Public, without fixed children. Migration 064 made the former
 * Public › Catalog this root, keeping its id; a database that never had one
 * gets it here, as `ensurePublicArea` provisions Public: an existing root is
 * answered from one read transaction for anyone who may read it; otherwise
 * only an administrator creates it, in one exclusive policy transaction,
 * through `folder.create` on `{kind:'catalog-root'}` with the administrator
 * as its owner (`folder.catalog.create`, exactly once under the database's
 * single-root rule). Anyone else is refused (`forbidden`) and nothing is
 * written. Returns `{value:Folder,etag,created}`.
 */
export async function ensureCatalogArea(c, administrators, args) {
  closedInput(args, ["actor", "requestId"]);
  const { actor, requestId } = args;
  const existing = await c.store.read(async (tx) => {
    const state = await c.authenticate(tx, actor);
    const root = await tx.folders.catalogRoot();
    if (root) {
      const resource = { kind: "folder", id: root.id },
        facts = await c.load(tx, actor, state, "folder.read", resource);
      c.decide(facts, actor, state.now, "folder.read", resource);
      return areaRootResult(c, root, false);
    }
    if (!(await administrators.evidence(tx, { actor, now: state.now })))
      throw new StoreError("forbidden");
    return null;
  });
  if (existing) return existing;
  const audit = commandAudit(actor, CATALOG_ROOT_AUDIT_ACTION, requestId);
  return c.store.transaction(
    async (tx) => {
      const state = await c.authenticate(tx, actor);
      const administrator = await administrators.evidence(tx, {
        actor,
        now: state.now,
      });
      if (!administrator) throw new StoreError("forbidden");
      const current = await tx.folders.catalogRoot();
      if (current) return areaRootResult(c, current, false);
      const resource = { kind: "catalog-root" },
        grants = [
          ownerGrant(c, actor),
          {
            id: randomUUID(),
            role: "reader",
            principal: {
              tenantId: c.settings.tenantId,
              type: EVERYONE_SIGNED_IN,
              objectId: c.settings.tenantId,
            },
          },
        ],
        operation = { accessMode: "restricted", ownerIds: [actor.id], grants };
      const facts = bindAdministratorEvidence(
          await c.load(tx, actor, state, "folder.create", resource, operation),
          { action: "folder.create", evidence: administrator },
        ),
        decision = evaluatePolicy({
          facts,
          actor,
          now: state.now,
          action: "folder.create",
          resource,
          operation,
        });
      if (["gate-closed", "forbidden"].includes(decision.code))
        throw new StoreError("forbidden");
      requireDecision(decision);
      const result = await tx.folders.createCatalogRoot({
        ownerId: actor.id,
        grants,
        tenantId: c.settings.tenantId,
        audit: {
          ...audit,
          details: { kind: "catalog-root", authority: administrator.source },
        },
      });
      if (!result.value) throw new StoreError("unavailable");
      return areaRootResult(c, result.value, result.created);
    },
    { policyMutation: true },
  );
}
/**
 * The Design area (DG-320, RS-27 concept §2.1 and §2.3): one restricted root
 * named Design beside Public and Catalog, readable by everyone signed in,
 * with the fixed sections Themes, Story designs and Document designs
 * (`DESIGN_AREA_CHILDREN`, migration 080). A migration has no owner to name,
 * so the runtime provisions it as `ensurePublicArea` provisions Public: a
 * complete area is answered from one read transaction for anyone who may
 * read it; otherwise only an administrator creates what is missing, in one
 * exclusive policy transaction: the root through `folder.create` on
 * `{kind:'design-root'}` with the administrator as its owner
 * (`folder.design.create`, exactly once under the database's single-root
 * rule), then each missing section (`folder.area.create`). Anyone else is
 * refused (`forbidden`) and nothing is written. Design owners are named
 * afterwards by an administrator, as co-owners of the root (the whole area)
 * or of one section (policy.mjs `folderRole`). Opening the area names nobody:
 * the provisioning administrator's owner grants on the root and the sections
 * are marked as the provisioning grants (migration 081), the owner of record,
 * and count as no design ownership; that administrator manages the area
 * through administrator evidence alone, which ends with their membership. Returns
 * `{value:Folder,etag,created,children:{[slot]:Folder}}`.
 */
export async function ensureDesignArea(c, administrators, args) {
  closedInput(args, ["actor", "requestId"]);
  const { actor, requestId } = args;
  const existing = await c.store.read(async (tx) => {
    const state = await c.authenticate(tx, actor);
    const root = await tx.folders.designRoot();
    const children =
      root &&
      (await presentChildren(c, tx, actor, state, root, DESIGN_AREA_CHILDREN));
    if (children) return areaRootResult(c, root, false, children);
    if (!(await administrators.evidence(tx, { actor, now: state.now })))
      throw new StoreError("forbidden");
    return null;
  });
  if (existing) return existing;
  const audit = commandAudit(actor, DESIGN_ROOT_AUDIT_ACTION, requestId);
  return c.store.transaction(
    async (tx) => {
      const state = await c.authenticate(tx, actor);
      const administrator = await administrators.evidence(tx, {
        actor,
        now: state.now,
      });
      if (!administrator) throw new StoreError("forbidden");
      let root = await tx.folders.designRoot(),
        created = false;
      if (!root) {
        const resource = { kind: "design-root" },
          grants = [
            ownerGrant(c, actor),
            {
              id: randomUUID(),
              role: "reader",
              principal: {
                tenantId: c.settings.tenantId,
                type: EVERYONE_SIGNED_IN,
                objectId: c.settings.tenantId,
              },
            },
          ],
          operation = {
            accessMode: "restricted",
            ownerIds: [actor.id],
            grants,
          };
        const facts = bindAdministratorEvidence(
            await c.load(
              tx,
              actor,
              state,
              "folder.create",
              resource,
              operation,
            ),
            { action: "folder.create", evidence: administrator },
          ),
          decision = evaluatePolicy({
            facts,
            actor,
            now: state.now,
            action: "folder.create",
            resource,
            operation,
          });
        if (["gate-closed", "forbidden"].includes(decision.code))
          throw new StoreError("forbidden");
        requireDecision(decision);
        const result = await tx.folders.createDesignRoot({
          ownerId: actor.id,
          grants,
          tenantId: c.settings.tenantId,
          audit: {
            ...audit,
            details: { kind: "design-root", authority: administrator.source },
          },
        });
        if (!result.value) throw new StoreError("unavailable");
        root = result.value;
        created = result.created;
      }
      const { children } = await ensureFixedChildren(
        c,
        tx,
        actor,
        state,
        root,
        DESIGN_AREA_CHILDREN,
        audit,
      );
      return areaRootResult(c, root, created, children);
    },
    { policyMutation: true },
  );
}
/**
 * `administratorEvidence` is the G-RESTRICTED-ADMIN group seam: `{check({actor,
 * now})}` returning actor-bound evidence or null. The default names no group.
 * Administrator authority is that group membership or an active Atlas
 * administrator grant read in the deciding transaction, never for a
 * suspended person (owner decision 2026-10-04; `createAdministratorAuthority`).
 */
/**
 * Which of these directory users hold an active Atlas invitation (DG-130),
 * read from the database. A store without the administration repository
 * answers none, which only narrows a search.
 */
async function invitedAmongIn(store, tenantId, objectIds) {
  return store.read((tx) => invitedAmongTx(tx, tenantId, objectIds));
}
/** `invitedAmongIn`, read in the transaction `tx` (DG-344). */
async function invitedAmongTx(tx, tenantId, objectIds) {
  if (typeof tx.administration?.byObjects !== "function") return new Set();
  const known = await tx.administration.byObjects({ tenantId, objectIds });
  return new Set(
    [...known].filter(([, entry]) => entry.invited).map(([id]) => id),
  );
}
const DIRECTORY_ID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/**
 * Which selected users hold an active invitation (DG-130), read before the
 * directory is asked, so an invited person outside the eligibility groups
 * is selectable like a group member (owner decision 2026-10-11). Only a
 * canonical directory ID can name a stored person; any other ID counts as
 * not invited and the directory decides on group membership alone, as
 * before. The deciding transaction confirms the invitation again
 * (`requireActiveInvitation`).
 */
async function invitedSelections(store, tenantId, objectIds) {
  const ids = [...new Set(objectIds)].filter((id) => DIRECTORY_ID.test(id));
  if (!ids.length) return new Set();
  return store.read((tx) => invitedSelectionsTx(tx, tenantId, ids));
}
/**
 * `invitedSelections`, read in the transaction `tx`: DG-344 reads it in the
 * check that precedes a folder creation or grant change (its manager and
 * If-Match check), saving that read its own transaction.
 */
async function invitedSelectionsTx(tx, tenantId, objectIds) {
  const ids = [...new Set(objectIds)].filter((id) => DIRECTORY_ID.test(id));
  if (!ids.length) return new Set();
  const invited = await invitedAmongTx(tx, tenantId, ids);
  if (!(invited instanceof Set)) throw new StoreError("unavailable");
  return invited;
}
/**
 * Evidence on the invitation basis (DG-130) admits a person only while that
 * invitation is active, so the deciding transaction reads it again under the
 * policy lock: a cancellation that commits first wins, and the cancelled
 * invitee is refused (`not-found`) like any other ineligible selection,
 * never made an owner or grantee. Group evidence needs no read.
 */
async function requireActiveInvitation(tx, subjectId, evidence) {
  if (evidence.eligibilityBasis === undefined) return;
  if (
    evidence.eligibilityBasis !== "invitation" ||
    typeof tx.subjects?.invited !== "function" ||
    (await tx.subjects.invited(subjectId)) !== true
  )
    throw new StoreError("not-found");
}
/**
 * The subject IDs among `ids` that hold an active invitation, read in `tx`.
 * Orphan recovery reads it once before asking the directory and once more
 * in the deciding transaction; a store that cannot answer fails closed,
 * because "nobody is invited" would make an invited owner look gone.
 */
async function invitedSubjects(tx, ids) {
  const invited = new Set();
  if (!ids.length) return invited;
  if (typeof tx.subjects?.invited !== "function")
    throw new StoreError("unavailable");
  for (const id of ids)
    if ((await tx.subjects.invited(id)) === true) invited.add(id);
  return invited;
}
export function createFolderServices(config) {
  const {
      directory,
      preconditions = tags,
      administratorEvidence = createGroupAdministratorEvidence({
        tenantId: config.tenantId,
      }),
      principalSearchLimit,
      principalSearchLimiter,
      // DG-133: the configured public origin the sharing email links (never
      // a request header) and its limit (createInvitationEmailLimit).
      shareEmailOrigin,
      shareEmailLimit,
      // DG-276: the inbox notifier (notification-services.mjs), optional.
      notifier = null,
      // DG-397 (DG-396 carry-over 4): the composed identity's kind, recorded
      // as `identity_provider` of a person a grant creates. Absent: the
      // repository default (`entra`).
      identityProvider,
    } = config,
    c = createServiceContext(config),
    // DG-403: the mail port (mail.mjs); without one, today's Graph send
    // through `directory`.
    mailer = mailOf(config),
    { store, settings, clock } = c,
    // DG-504: the optional Idempotency-Key of the two sharing emails.
    emailKeys = createEmailKeys(c),
    // DG-504 milestone 2: the optional Idempotency-Key of a folder create.
    requestKeys = createRequestKeys(c),
    // Per-credential and process-wide bound on directory searches; the
    // composition shares one instance with the administration directory
    // search (DG-130), so both draw on the same limits.
    searchLimit =
      principalSearchLimiter ??
      createPrincipalSearchLimit(principalSearchLimit, c.clock),
    administrators = createAdministratorAuthority({
      tenantId: settings.tenantId,
      groupEvidence: administratorEvidence,
    }),
    // One email per person and folder per 10 minutes, 30 per sharer per hour.
    shareLimit = shareEmailLimit ?? createInvitationEmailLimit({ clock }),
    // DG-129: runs after a commit that rewrote the hosted catalog (a folder
    // in the Trash took a Catalog entry with it, GitHub #16).
    catalogChanged =
      typeof config.onCatalogChange === "function"
        ? config.onCatalogChange
        : () => {};
  // Group membership (the seam) or an active Atlas grant read in this
  // transaction; a suspended actor never qualifies.
  function administratorFact(tx, actor, state) {
    return administrators.evidence(tx, { actor, now: state.now });
  }
  async function manager(tx, actor, id, authenticated) {
    const state = authenticated ?? (await c.authenticate(tx, actor)),
      facts = await c.load(
        tx,
        actor,
        state,
        "folder.read",
        { kind: "folder", id },
        { visibleParent: true },
      );
    requireDecision(
      authorizeFolderManager({ actor, folderId: id, facts, now: state.now }),
    );
    return { state, facts };
  }
  async function precheck(actor, id) {
    return store.read((tx) => manager(tx, actor, id));
  }
  /**
   * `leaverObjectId` names the Personal area owner of a managed folder: a
   * definitive directory refusal for exactly that retained owner becomes
   * short-lived ineligibility evidence (the leaver rule) instead of a
   * refusal. Any other failure, including an outage, still fails closed.
   *
   * `self` (the acting person) is not asked about again: their own
   * selection takes the evidence their request was authenticated with,
   * which is what the policy decides on for the actor anyway (facts.mjs).
   * With delegated directory access a fresh lookup of the actor needs the
   * token held for them in this process, and a restart or release loses it,
   * so every folder they created in their own Personal area failed with a
   * directory outage until they signed in again.
   */
  /**
   * The directory selections of `owners` and `grants` to inspect, by type
   * and directory ID; refused `invalid-input` for another tenant's and
   * `capacity-exceeded` past 100, before any invitation read.
   */
  function selectionsOf(owners, grants) {
    const selections = new Map();
    for (const p of [...owners, ...grants.map((g) => g.principal)]) {
      if (p.tenantId !== settings.tenantId)
        throw new StoreError("invalid-input");
      // The built-in "everyone signed in" entry names nobody in the
      // directory: there is nothing to inspect (validateSelections checked it).
      if (p.type === EVERYONE_SIGNED_IN) continue;
      selections.set(JSON.stringify([p.type, p.objectId]), p);
    }
    // The same bound as the inspection itself, before the invitation read.
    if (selections.size > 100) throw new StoreError("capacity-exceeded");
    return selections;
  }
  const selectedUsers = (selections) =>
    [...selections.values()]
      .filter((p) => p.type === "user")
      .map((p) => p.objectId);
  /**
   * DG-344: the invitations of the users `owners` and `grants` select, read
   * in `tx` (the check before a folder creation or grant change), refused
   * as `inspectSelections` refuses them; pass the answer to it as `known`.
   */
  async function invitedOf(tx, owners, grants) {
    return invitedSelectionsTx(
      tx,
      settings.tenantId,
      selectedUsers(selectionsOf(owners, grants)),
    );
  }
  async function inspectSelections(
    owners,
    grants,
    leaverObjectId = null,
    self = null,
    known = null,
  ) {
    const selections = selectionsOf(owners, grants);
    const invited =
      known ??
      (await invitedSelections(
        store,
        settings.tenantId,
        selectedUsers(selections),
      ));
    return boundedInspection(selections, async (p, budget) => {
      if (p.type === "user" && self !== null && p.objectId === self.objectId) {
        const e = actorEvidence(self);
        fresh(e, p, settings.tenantId, clock());
        return e;
      }
      let e;
      try {
        e = await (p.type === "user"
          ? directory.inspect(p.objectId, budget, {
              invited: invited.has(p.objectId),
            })
          : directory.inspectGroup(p.objectId, budget));
      } catch (error) {
        // A definitively ineligible selection (guest, disabled, outside the
        // eligibility groups) is not the actor's authentication failure.
        if (
          error instanceof IdentityError &&
          error.code === "authentication-required"
        ) {
          if (
            p.type === "user" &&
            leaverObjectId !== null &&
            p.objectId === leaverObjectId &&
            owners.some((o) => o.objectId === leaverObjectId)
          ) {
            const verifiedAt = clock();
            return {
              tenantId: settings.tenantId,
              objectId: p.objectId,
              eligible: false,
              complete: true,
              verifiedAt,
              expiresAt: verifiedAt + INELIGIBILITY_EVIDENCE_MS,
            };
          }
          throw new StoreError("not-found");
        }
        throw error;
      }
      fresh(e, p, settings.tenantId, clock());
      return e;
    });
  }
  /**
   * Current standing of recorded owners for orphan recovery: fresh eligible
   * evidence, or fresh proof that the directory refuses the subject. An
   * unavailable or malformed answer fails the operation closed. `invited`
   * holds the subject IDs with an active invitation (DG-130): such an owner
   * outside the eligibility groups is eligible, exactly like a group member;
   * the caller confirms the invitations again in the deciding transaction.
   */
  async function inspectStanding(subjects, invited) {
    const selections = new Map(
      subjects.map((s) => [
        s.id,
        {
          type: "user",
          tenantId: settings.tenantId,
          objectId: s.objectId,
          invited: invited.has(s.id),
        },
      ]),
    );
    return boundedInspection(selections, async (p, budget) => {
      let e;
      try {
        e = await directory.inspect(p.objectId, budget, {
          invited: p.invited,
        });
      } catch (error) {
        if (directorySignInRequired(error)) throw error;
        if (
          !(error instanceof IdentityError) ||
          error.code !== "authentication-required"
        )
          throw inspectionFailure("worker-failed", error);
        const verifiedAt = clock();
        return {
          tenantId: settings.tenantId,
          objectId: p.objectId,
          eligible: false,
          complete: true,
          verifiedAt,
          expiresAt: verifiedAt + INELIGIBILITY_EVIDENCE_MS,
        };
      }
      try {
        fresh(e, p, settings.tenantId, clock());
      } catch (error) {
        throw inspectionFailure("evidence-invalid", error);
      }
      return { ...e, eligible: true };
    });
  }
  async function boundedInspection(selections, inspectOne) {
    if (selections.size > 100) throw new StoreError("capacity-exceeded");
    const evidence = new Map(),
      budget = directory?.operationBudget?.();
    if (
      [...selections.values()].filter((p) => p.type === "user").length >
      (budget?.maxUserInspections ?? 100)
    )
      throw new StoreError("capacity-exceeded");
    const deadline =
      clock() + Math.min(directory?.operationTimeoutMs ?? 10000, 30000);
    let timer,
      stopped = false;
    // The first failure (or the deadline) ends the whole inspection: no
    // worker starts another directory call, and in-flight calls are aborted
    // through the shared budget signal in `finally`.
    const halted = () =>
      stopped || budget?.controller?.signal?.aborted === true;
    const work = (async () => {
      const entries = [...selections.entries()];
      let offset = 0;
      await Promise.all(
        Array.from(
          { length: Math.min(budget?.concurrency ?? 4, entries.length) },
          async () => {
            try {
              while (offset < entries.length) {
                if (halted()) throw inspectionFailure("inspection-halted");
                if (clock() >= deadline)
                  throw inspectionFailure("deadline-exceeded");
                const [key, p] = entries[offset++];
                const e = await inspectOne(p, budget);
                if (halted()) throw inspectionFailure("inspection-halted");
                evidence.set(key, e);
              }
            } catch (error) {
              stopped = true;
              throw error;
            }
          },
        ),
      );
      return evidence;
    })();
    try {
      return await Promise.race([
        work,
        new Promise((_, reject) => {
          timer = setTimeout(
            () => reject(inspectionFailure("deadline-exceeded")),
            Math.max(1, deadline - clock()),
          );
        }),
      ]);
    } catch (e) {
      if (e instanceof StoreError) throw e;
      throw inspectionFailure("worker-failed", e);
    } finally {
      clearTimeout(timer);
      stopped = true;
      // The budget belongs to this one inspection; aborting it also after
      // success releases nothing still needed.
      try {
        budget?.controller?.abort?.();
      } catch {
        // An abort listener failure must not replace the outcome.
      }
    }
  }
  function validateSelections(owners, grants) {
    if (
      new Set(owners.map((p) => p.objectId)).size !== owners.length ||
      new Set(
        grants.map((g) =>
          JSON.stringify([
            g.principal.tenantId,
            g.principal.type,
            g.principal.objectId,
          ]),
        ),
      ).size !== grants.length
    )
      throw new StoreError("invalid-input");
    // "Everyone signed in to Atlas" (DG-109): exactly this tenant, reader
    // only, never an owner. The policy and the database repeat both rules.
    if (
      owners.some((p) => p.type !== "user") ||
      grants.some(
        (g) =>
          g.principal.type === EVERYONE_SIGNED_IN &&
          (g.principal.tenantId !== settings.tenantId ||
            g.principal.objectId !== settings.tenantId ||
            g.role !== "reader"),
      )
    )
      throw new StoreError("invalid-input");
    for (const p of owners)
      if (
        !grants.some(
          (g) =>
            g.principal.type === "user" &&
            g.principal.tenantId === p.tenantId &&
            g.principal.objectId === p.objectId &&
            g.role === "folder-owner",
        )
      )
        throw new StoreError("invalid-input");
    if (
      grants.some(
        (g) =>
          g.role === "folder-owner" &&
          g.principal.type === "user" &&
          !owners.some(
            (p) =>
              p.objectId === g.principal.objectId &&
              p.tenantId === g.principal.tenantId,
          ),
      )
    )
      throw new StoreError("invalid-input");
  }
  /**
   * Whether a person suspended in Atlas keeps exactly the assignment they
   * already hold on the folder being changed. `current` is that folder's
   * explicit state (`{ownerIds, grants}`) for a grant replacement and null
   * for every other selection (folder or root creation, a shared diagram's
   * owner), where nothing is kept.
   */
  function keepsAssignment(current, subject, objectId, owners, grants) {
    if (current === null) return false;
    if (
      owners.some((p) => p.objectId === objectId) &&
      !current.ownerIds.includes(subject.id)
    )
      return false;
    return grants
      .filter(
        (g) =>
          g.principal.type === "user" &&
          g.principal.tenantId === settings.tenantId &&
          g.principal.objectId === objectId,
      )
      .every((g) =>
        current.grants.some(
          (c) =>
            c.principalType === "user" &&
            c.tenantId === settings.tenantId &&
            c.objectId === objectId &&
            c.role === g.role,
        ),
      );
  }
  /**
   * Maps inspected selections to Atlas subjects inside the deciding
   * transaction. A person suspended in Atlas (owner decision 2026-10-04,
   * schema 9) cannot act there although the directory may still allow them,
   * so they never become a new owner, grantee or shared diagram owner: such
   * a selection is `not-found`, like one the directory refuses. A grant
   * replacement (`current`) may keep a suspended person listed exactly as
   * before, so a reversible suspension never forces co-owners to remove
   * them, but at least one selected owner must be able to act (neither
   * suspended nor a leaver). The suspension is read from the subject row
   * mapped here, under the caller's exclusive policy lock, and so is the
   * active invitation behind invitation evidence (DG-130): a person whose
   * invitation was cancelled since the directory was asked is `not-found`.
   */
  async function mappings(tx, evidence, owners, grants, now, current = null) {
    const assignmentEvidence = {},
      ids = new Map(),
      active = new Set();
    for (const [key, e] of evidence) {
      const [type, objectId] = JSON.parse(key);
      if (type === "user" && e.eligible === false) {
        // Leaver evidence: the retained owner is already a mapped subject;
        // nothing is upserted and the policy decides whether it counts.
        const subject = await tx.subjects.find({
          tenantId: settings.tenantId,
          objectId,
        });
        if (
          !subject ||
          e.complete !== true ||
          !(e.verifiedAt <= now && now < e.expiresAt)
        )
          throw new StoreError("not-found");
        ids.set(objectId, subject.id);
        assignmentEvidence[subject.id] = { ...e, id: subject.id };
        continue;
      }
      fresh(
        e,
        { type, objectId, tenantId: settings.tenantId },
        settings.tenantId,
        now,
      );
      if (type === "user") {
        const subject = await tx.subjects.upsert({
          tenantId: settings.tenantId,
          objectId,
          displayName: e.displayName,
          identityProvider,
        });
        // Invitation evidence holds only while the invitation is active now.
        await requireActiveInvitation(tx, subject.id, e);
        if (subject.suspendedAt != null) {
          if (!keepsAssignment(current, subject, objectId, owners, grants))
            throw new StoreError("not-found");
        } else active.add(objectId);
        ids.set(objectId, subject.id);
        assignmentEvidence[subject.id] = { ...e, id: subject.id };
      }
    }
    if (!owners.some((p) => active.has(p.objectId)))
      throw new StoreError("not-found");
    return {
      assignmentEvidence,
      ownerIds: owners.map((p) => ids.get(p.objectId)),
      grants: grants.map((g) => ({
        id: randomUUID(),
        role: g.role,
        principal: { ...g.principal },
      })),
    };
  }
  async function policyMutation(
    {
      actor,
      input,
      folderId,
      ifMatch,
      requestId,
      project = null,
      retry = null,
    },
    create,
  ) {
    validateRequest(create ? "CreateFolder" : "SetGrants", input);
    // DG-260: `project` (createProjectFolder only) is `{ within }`, run in
    // this transaction after the folder exists; it places the project file.
    if (project !== null && (!create || typeof project.within !== "function"))
      throw new StoreError("invalid-input");
    // CreateFolder may omit `owners` only for a parent in the caller's own
    // Personal tree (checked below, after the parent's authority); a root
    // bootstrap always names its owners.
    const defaultOwners = create && input.owners === undefined;
    if (defaultOwners && input.parentId === null)
      throw new StoreError("invalid-input");
    if (create && input.parentId === null)
      return bootstrapRoot({ actor, input, requestId, retry });
    const id = requireUuid(create ? input.parentId : folderId),
      action = create ? "folder.create" : "folder.manage";
    const audit = commandAudit(actor, action, requestId);
    if (!create) preconditions.validateIfMatch(ifMatch);
    // DG-506: SetGrants names exactly one of accessMode and generalAccess;
    // `sent` keeps the request, `input` becomes what it stands for on the
    // folder (resolveGeneralAccess), read again under the lock below.
    const sent = input;
    if (
      !create &&
      (input.accessMode === undefined) === (input.generalAccess === undefined)
    )
      throw new StoreError("invalid-input");
    if (!defaultOwners) validateSelections(input.owners, input.grants);
    // Only an authorized manager learns that an ETag is stale, and a stale
    // one costs no directory work. The locked check below stays decisive.
    // DG-344: the same check reads the selected users' invitations (unless
    // the owners are filled in below), after everything it refuses.
    const { leaverObjectId, invited } = await store.read(async (tx) => {
      const { facts } = await manager(tx, actor, id);
      if (defaultOwners) {
        // Only a manager of the parent learns whether owners may be
        // omitted there; anyone else already got the parent's 404.
        const areaOwner = await tx.readModels.folders.personalArea({
          tenantId: settings.tenantId,
          id,
          maxDepth: settings.limits.maxFolderDepth - 1,
        });
        if (areaOwner !== actor.id) throw new StoreError("invalid-input");
        return { leaverObjectId: null, invited: null };
      }
      if (create)
        return {
          leaverObjectId: null,
          invited: await invitedOf(tx, input.owners, input.grants),
        };
      preconditions.requireIfMatch({
        ifMatch,
        tenantId: settings.tenantId,
        kind: "folder",
        id,
        lockedVersion: (await tx.folders.get(id)).version,
      });
      input = resolveGeneralAccess(sent, facts.folders[id], facts);
      // The Personal area owner of a managed folder may be a leaver whom
      // co-owners keep listed (leaver rule); everyone else needs evidence.
      const areaOwner = await tx.readModels.folders.personalArea({
        tenantId: settings.tenantId,
        id,
        maxDepth: settings.limits.maxFolderDepth - 1,
      });
      return {
        leaverObjectId:
          areaOwner === null || areaOwner === actor.id
            ? null
            : (
                await tx.readModels.subjects.get({
                  tenantId: settings.tenantId,
                  id: areaOwner,
                })
              ).objectId,
        invited: await invitedOf(tx, input.owners, input.grants),
      };
    });
    if (defaultOwners) {
      // The caller becomes the only owner, with the matching folder-owner
      // grant. This only fills in what the caller could have sent; the
      // locked policy evaluation below stays decisive for these owners.
      input = personalDefaultOwners(input, actor, settings.tenantId);
      validateSelections(input.owners, input.grants);
    }
    const evidence = await inspectSelections(
      input.owners,
      input.grants,
      leaverObjectId,
      actor,
      invited,
    );
    return store.transaction(
      async (tx) => {
        const state = await c.authenticate(tx, actor);
        // DG-504: a concurrent duplicate waits on the key and replays.
        const earlier = await requestKeys.earlier(tx, retry, { lock: true });
        if (earlier) return { replayedFolderId: earlier.folderId };
        // Current authority precedes provisional mappings and aggregate preconditions.
        const authority = await manager(tx, actor, id, state);
        const locked = await tx.folders.get(id, { lock: true });
        await c.refresh(tx, actor, state);
        // DG-260: Public › Projects holds only project folders, which
        // createProject makes (RS-23 contract §3: groups do not exist).
        if (create && project === null && locked.slot === "public-projects")
          throw new StoreError("project-folder-create");
        // DG-256: Public › Products holds groups too (RS-22 §5); a product
        // folder is made by createProduct through the same path.
        const expectedVersion = create
          ? null
          : preconditions.requireIfMatch({
              ifMatch,
              tenantId: settings.tenantId,
              kind: "folder",
              id,
              lockedVersion: locked.version,
            });
        // DG-506: General access resolved on the folder as locked (the
        // If-Match held, so it is the folder the check above resolved on);
        // only the Everyone signed in grant can differ from what was
        // inspected, and it names nobody in the directory.
        if (!create)
          input = resolveGeneralAccess(
            sent,
            {
              id,
              accessMode: locked.accessMode,
              parentId: locked.parentId,
            },
            authority.facts,
          );
        // A grant replacement may keep a suspended person's existing
        // assignment; `locked` is the parent folder on creation.
        const current = create
          ? null
          : { ownerIds: locked.ownerIds, grants: await tx.grants.list(id) };
        const selected = await mappings(
            tx,
            evidence,
            input.owners,
            input.grants,
            state.now,
            current,
          ),
          operation = { ...selected, accessMode: input.accessMode };
        delete operation.assignmentEvidence;
        const facts = await c.load(
          tx,
          actor,
          state,
          action,
          { kind: "folder", id },
          operation,
          selected.assignmentEvidence,
        );
        c.decide(
          facts,
          actor,
          state.now,
          action,
          { kind: "folder", id },
          operation,
        );
        // DG-132: a narrower access list that locks people out of diagrams
        // using what the folder holds needs the caller's acknowledgement,
        // decided on the state this transaction changes.
        if (
          !create &&
          input.acknowledgeLockout !== true &&
          (await computeLockout(tx, settings.tenantId, {
            kind: "access",
            folderId: id,
            accessMode: input.accessMode,
            grants: input.grants,
          }))
        )
          throw new StoreError("lockout-unacknowledged");
        // DG-502: the caller is the sharer of every grant this writes new.
        const value = create
          ? await tx.folders.create({
              parentId: id,
              name: input.name,
              accessMode: input.accessMode,
              tenantId: settings.tenantId,
              ...selected,
              audit,
              grantedBy: actor.id,
            })
          : await tx.folders.replacePolicy({
              id,
              expectedVersion,
              accessMode: input.accessMode,
              tenantId: settings.tenantId,
              ...selected,
              audit,
              grantedBy: actor.id,
            });
        if (create)
          await requestKeys.keep(tx, retry, {
            version: 1,
            folderId: value.id,
          });
        if (project !== null) {
          const placed = await project.within(tx, { state, folder: value });
          return {
            value: {
              folder: await withProfile(
                tx,
                actor,
                folderDto(value, facts, actor, state.now),
              ),
              ...placed.value,
            },
            etag: placed.etag,
          };
        }
        return {
          value: await withProfile(
            tx,
            actor,
            folderDto(value, facts, actor, state.now),
          ),
          etag: preconditions.aggregateEtag({
            tenantId: settings.tenantId,
            kind: "folder",
            id: value.id,
            version: value.version,
          }),
        };
      },
      { policyMutation: true },
    );
  }
  /**
   * G-RESTRICTED-ADMIN root bootstrap. Only checked administrator evidence
   * authorizes a top-level folder; the administrator gains no access unless
   * they are among the selected owners or grants. Audited as a distinct
   * action in the same policy-epoch transaction.
   */
  async function bootstrapRoot({ actor, input, requestId, retry = null }) {
    const audit = {
      ...commandAudit(actor, ADMINISTRATOR_AUDIT_ACTIONS.rootCreate, requestId),
    };
    validateSelections(input.owners, input.grants);
    await store.read(async (tx) => {
      const state = await c.authenticate(tx, actor);
      if (!(await administratorFact(tx, actor, state)))
        throw new StoreError("forbidden");
    });
    const evidence = await inspectSelections(
      input.owners,
      input.grants,
      null,
      actor,
    );
    return store.transaction(
      async (tx) => {
        const state = await c.authenticate(tx, actor);
        const earlier = await requestKeys.earlier(tx, retry, { lock: true });
        if (earlier) return { replayedFolderId: earlier.folderId };
        const administrator = await administratorFact(tx, actor, state);
        if (!administrator) throw new StoreError("forbidden");
        const selected = await mappings(
            tx,
            evidence,
            input.owners,
            input.grants,
            state.now,
          ),
          operation = { ...selected, accessMode: input.accessMode };
        delete operation.assignmentEvidence;
        const resource = { kind: "root" },
          facts = bindAdministratorEvidence(
            await c.load(
              tx,
              actor,
              state,
              "folder.create",
              resource,
              operation,
              selected.assignmentEvidence,
            ),
            { action: "folder.create", evidence: administrator },
          ),
          decision = evaluatePolicy({
            facts,
            actor,
            now: state.now,
            action: "folder.create",
            resource,
            operation,
          });
        // No hidden resource is involved, so refusal is an explicit 403.
        if (["gate-closed", "forbidden"].includes(decision.code))
          throw new StoreError("forbidden");
        requireDecision(decision);
        const value = await tx.folders.create({
          parentId: null,
          name: input.name,
          accessMode: input.accessMode,
          tenantId: settings.tenantId,
          ...selected,
          audit: {
            ...audit,
            details: { authority: administrator.source },
          },
          grantedBy: actor.id,
        });
        await requestKeys.keep(tx, retry, { version: 1, folderId: value.id });
        return {
          value: await withProfile(
            tx,
            actor,
            folderDto(value, facts, actor, state.now),
          ),
          etag: preconditions.aggregateEtag({
            tenantId: settings.tenantId,
            kind: "folder",
            id: value.id,
            version: value.version,
          }),
        };
      },
      { policyMutation: true },
    );
  }
  async function recoveryFacts(tx, actor, state, folderId, assignmentEvidence) {
    const administrator = await administratorFact(tx, actor, state);
    // Without administrator authority nothing about the folder is disclosed.
    if (!administrator) throw new StoreError("not-found");
    const facts = await c.load(
      tx,
      actor,
      state,
      "recovery.reassign",
      { kind: "folder", id: folderId },
      {},
      assignmentEvidence,
    );
    return {
      administrator,
      facts: bindAdministratorEvidence(facts, {
        action: "recovery.reassign",
        evidence: administrator,
      }),
    };
  }
  /** Explicit owners on the inherited path up to the folder's boundary. */
  function boundaryOwners(facts, folderId) {
    const owners = new Map(),
      seen = new Set();
    for (let id = folderId; id !== null;) {
      const folder = facts.folders[id];
      if (!folder || seen.has(id)) throw new StoreError("unavailable");
      seen.add(id);
      for (const ownerId of folder.ownerIds)
        owners.set(ownerId, {
          id: ownerId,
          objectId: facts.subjects[ownerId].objectId,
        });
      if (folder.accessMode === "restricted") break;
      id = folder.parentId;
    }
    return [...owners.values()];
  }
  /**
   * G-RESTRICTED-ADMIN exceptional recovery: replace the explicit owners of
   * an orphaned folder (no eligible explicit owner left on its boundary path)
   * with one eligible employee. The administrator must not assign themselves,
   * reads no content, and receives only the recovery record. Inheritance and
   * every other grant stay unchanged. Audited as a distinct action with the
   * reason and ticket in the same policy-epoch transaction, under If-Match.
   * A former owner counts as gone on directory proof, or on an Atlas
   * suspension made by another administrator (`suspendedByAnother`); an
   * owner this administrator suspended while the directory still allows
   * them is `conflict`. An owner holding an active invitation (DG-130) is
   * eligible like a group member, so their folder is `conflict` until the
   * invitation is cancelled; an invitation made or cancelled while the
   * request runs is `conflict` too, never a takeover.
   */
  async function reassignOrphanOwner({
    actor,
    folderId,
    input,
    ifMatch,
    requestId,
  }) {
    validateRequest("RecoveryRequest", input);
    requireUuid(folderId);
    requireUuid(input.newOwnerId);
    auditText(input.reason);
    auditText(input.ticketReference);
    preconditions.validateIfMatch(ifMatch);
    const audit = commandAudit(
      actor,
      ADMINISTRATOR_AUDIT_ACTIONS.ownerRecovery,
      requestId,
    );
    if (input.newOwnerId === actor.id) throw new StoreError("forbidden");
    const plan = await store.read(async (tx) => {
      const state = await c.authenticate(tx, actor),
        { facts } = await recoveryFacts(tx, actor, state, folderId);
      // A Personal area is never handed to someone else; before any owner
      // standing is inspected, it is as unknown to the administrator as a
      // missing folder. The policy refuses it again in the transaction.
      if (facts.personalAreas?.[folderId] !== null)
        throw new StoreError("not-found");
      // Every administrator owns the Public area through their role
      // (DG-126), so it never needs a new owner; the policy refuses it too.
      if (touchesPublicArea(facts)) throw new StoreError("conflict");
      const assignee = await tx.readModels
        .withMetadataBudget({ maxBytes: state.readBudget.metadataBytes })
        .subjects.get({ tenantId: settings.tenantId, id: input.newOwnerId });
      if (assignee.tenantId !== settings.tenantId)
        throw new StoreError("not-found");
      const former = boundaryOwners(facts, folderId),
        stored = await tx.administration.standing({
          tenantId: settings.tenantId,
          ids: [...former.map((owner) => owner.id), assignee.id],
        });
      // A suspended person never becomes the accountable owner; refused
      // like any other ineligible selection.
      if (stored.get(assignee.id)?.standing === "suspended")
        throw new StoreError("not-found");
      // Suspended in Atlas by another administrator: no longer eligible
      // for orphan purposes, so the directory is not asked about them (it
      // would still say eligible). Owners this administrator suspended are
      // asked like everyone else (separation of duties).
      const suspended = new Set(
        former
          .filter((owner) => suspendedByAnother(stored.get(owner.id), actor.id))
          .map((owner) => owner.id),
      );
      return {
        former,
        suspended,
        // DG-130: an owner holding an active invitation is asked as an
        // invited person, so they stay an eligible owner outside the groups.
        invited: await invitedSubjects(
          tx,
          former
            .filter((owner) => !suspended.has(owner.id))
            .map((owner) => owner.id),
        ),
        assignee: { id: assignee.id, objectId: assignee.objectId },
      };
    });
    const standing = await inspectStanding(
      plan.former.filter((owner) => !plan.suspended.has(owner.id)),
      plan.invited,
    );
    // Fail early; the transaction's policy decision stays authoritative.
    if ([...standing.values()].some((e) => e.eligible === true))
      throw new StoreError("conflict");
    const selection = {
        type: "user",
        tenantId: settings.tenantId,
        objectId: plan.assignee.objectId,
      },
      assigneeEvidence = (await inspectSelections([selection], [])).get(
        JSON.stringify(["user", selection.objectId]),
      );
    const recoveryId = randomUUID();
    return store.transaction(
      async (tx) => {
        const state = await c.authenticate(tx, actor);
        if (!(await administratorFact(tx, actor, state)))
          throw new StoreError("not-found");
        const locked = await tx.folders.get(folderId, { lock: true });
        await c.refresh(tx, actor, state);
        const expectedVersion = preconditions.requireIfMatch({
          ifMatch,
          tenantId: settings.tenantId,
          kind: "folder",
          id: folderId,
          lockedVersion: locked.version,
        });
        // Suspension is read again under the policy lock: it is the stored
        // evidence that a former owner no longer counts, and it must still
        // hold, made by another administrator. Someone reinstated (or
        // suspended again by this administrator) since the plan has no
        // directory standing here, so the request is a conflict to retry.
        const stored = await tx.administration.standing({
          tenantId: settings.tenantId,
          ids: [...plan.former.map((owner) => owner.id), plan.assignee.id],
        });
        if (stored.get(plan.assignee.id)?.standing === "suspended")
          throw new StoreError("not-found");
        // An invited assignee needs the invitation still active now.
        await requireActiveInvitation(tx, plan.assignee.id, assigneeEvidence);
        // DG-130: the directory was asked with the invitations read in the
        // plan. One made or cancelled since then changes that owner's
        // standing, so the request is a conflict to retry: a cancelled
        // invitee's folder becomes recoverable on the retry, and an owner
        // invited meanwhile is never treated as gone.
        const invitedNow = await invitedSubjects(
          tx,
          plan.former
            .filter((owner) => standing.has(owner.id))
            .map((owner) => owner.id),
        );
        const assignmentEvidence = {
          [plan.assignee.id]: { ...assigneeEvidence, id: plan.assignee.id },
        };
        for (const owner of plan.former) {
          if (owner.id === plan.assignee.id) continue;
          const ownerStored = stored.get(owner.id);
          if (suspendedByAnother(ownerStored, actor.id))
            assignmentEvidence[owner.id] = {
              id: owner.id,
              tenantId: settings.tenantId,
              objectId: owner.objectId,
              eligible: false,
              suspended: true,
              // The policy refuses suspension evidence naming the deciding
              // administrator (separation-of-duties).
              suspendedBy: ownerStored.suspendedBy,
              complete: true,
              verifiedAt: state.now,
              expiresAt: state.now + INELIGIBILITY_EVIDENCE_MS,
            };
          else if (standing.has(owner.id)) {
            if (invitedNow.has(owner.id) !== plan.invited.has(owner.id))
              throw new StoreError("conflict");
            assignmentEvidence[owner.id] = {
              ...standing.get(owner.id),
              id: owner.id,
            };
          } else throw new StoreError("conflict");
        }
        const { administrator, facts } = await recoveryFacts(
          tx,
          actor,
          state,
          folderId,
          assignmentEvidence,
        );
        const target = facts.folders[folderId],
          formerObjects = new Set(
            target.ownerIds.map((id) => facts.subjects[id].objectId),
          ),
          grants = facts.grants[folderId]
            .filter(
              (g) =>
                !(
                  g.principal.type === "user" &&
                  g.role === "folder-owner" &&
                  formerObjects.has(g.principal.objectId)
                ),
            )
            .map((g) => ({
              id: g.id,
              role: g.role,
              principal: { ...g.principal },
            })),
          existing = grants.find(
            (g) =>
              g.principal.type === "user" &&
              g.principal.objectId === plan.assignee.objectId,
          );
        if (existing) existing.role = "folder-owner";
        else
          grants.push({
            id: randomUUID(),
            role: "folder-owner",
            principal: { ...selection },
          });
        const operation = {
            accessMode: target.accessMode,
            ownerIds: [plan.assignee.id],
            grants,
          },
          decision = evaluatePolicy({
            facts,
            actor,
            now: state.now,
            action: "recovery.reassign",
            resource: { kind: "folder", id: folderId },
            operation,
          });
        if (["owner-present", "separation-of-duties"].includes(decision.code))
          throw new StoreError("conflict");
        requireDecision(decision);
        const value = await tx.folders.replacePolicy({
          id: folderId,
          expectedVersion,
          accessMode: target.accessMode,
          ownerIds: operation.ownerIds,
          grants,
          tenantId: settings.tenantId,
          audit: {
            ...audit,
            details: {
              recoveryId,
              kind: "orphan-owner-reassignment",
              authority: administrator.source,
              reason: input.reason,
              ticketReference: input.ticketReference,
              formerOwnerIds: [...target.ownerIds],
              newOwnerId: plan.assignee.id,
            },
          },
        });
        const recovery = {
          id: recoveryId,
          resourceId: folderId,
          actorId: actor.id,
          newOwnerId: plan.assignee.id,
          reason: input.reason,
          ticketReference: input.ticketReference,
          createdAt: new Date(state.now).toISOString(),
        };
        validateManagedModel("Recovery", recovery);
        return {
          value: recovery,
          etag: preconditions.aggregateEtag({
            tenantId: settings.tenantId,
            kind: "folder",
            id: value.id,
            version: value.version,
          }),
        };
      },
      { policyMutation: true },
    );
  }
  /**
   * One orphaned-folder item for the administrator `viewerId`, or undefined
   * when `id` is not orphaned by stored evidence: a team folder (not in any
   * Personal tree, nor in the Public area, which every administrator owns
   * through their role, DG-126) where every explicit owner on its inherited
   * path up to and including its access boundary is last known ineligible or
   * suspended by another administrator (`suspendedByAnother`), and no group
   * holds folder-owner on that path (the recovery rule, with stored standing
   * in place of live directory answers). Metadata only: ID, name, the
   * folder's own former owners' display names and the folder ETag for
   * recovery.
   *
   * DG-262: a project folder in the Public area whose project's `owner`
   * (of its head) stands aside so is listed too, with the project file's
   * `projectDocumentId` and that owner as the former owner: an
   * administrator hands the project over (PUT /projects/{id}/owner). Its
   * other owners and the administrators' role do not hide it.
   */
  async function orphanItem(tx, reads, id, viewerId) {
    const area = await reads.folders.areaRoot({
      tenantId: settings.tenantId,
      id,
      maxDepth: settings.limits.maxFolderDepth - 1,
    });
    if (area.personalOwnerId !== null) return undefined;
    if (area.slot === "public-root")
      return orphanProject(tx, reads, id, viewerId);
    // DG-299: the Catalog is curated like Public, where an administrator
    // owns everything, and holds no projects: nothing there is orphaned.
    // DG-320: so is the Design area, whose owners of record are its
    // provisioning administrators and whose design owners are optional.
    if (area.slot === "catalog-root" || area.slot === DESIGN_ROOT_SLOT)
      return undefined;
    return orphanFolder(tx, reads, id, viewerId);
  }
  /** DG-262: the orphaned-project item of Public folder `id`, or undefined. */
  async function orphanProject(tx, reads, id, viewerId) {
    const project = await tx.projects.fileInFolder(id);
    if (!project) return undefined;
    const owner = profileOf(project.headText).owner?.subject;
    if (typeof owner !== "string") return undefined;
    const stored = (
      await tx.administration.standing({
        tenantId: settings.tenantId,
        ids: [owner],
      })
    ).get(owner);
    if (!(
      stored?.eligibility === "ineligible" ||
      suspendedByAnother(stored, viewerId)
    ))
      return undefined;
    const [target] = (
      await reads.folders.readAncestry({
        tenantId: settings.tenantId,
        id,
        maxDepth: settings.limits.maxFolderDepth - 1,
        maxNodes: settings.limits.maxFolderDepth,
        maxMembers: settings.readBudget.folderMembers,
      })
    ).items;
    if (target?.id !== id) return undefined;
    const name = target.owners.find((o) => o.id === owner)?.displayName;
    const [person] = name ? [] : await tx.comments.people([owner]);
    return {
      id: target.id,
      name: target.name,
      formerOwners: [
        { displayName: name ?? person?.displayName ?? "Unknown person" },
      ],
      etag: preconditions.aggregateEtag({
        tenantId: settings.tenantId,
        kind: "folder",
        id: target.id,
        version: String(target.version),
      }),
      projectDocumentId: project.documentId,
    };
  }
  /** The orphaned-folder item of team folder `id`, or undefined. */
  async function orphanFolder(tx, reads, id, viewerId) {
    const path = (
      await reads.folders.readAncestry({
        tenantId: settings.tenantId,
        id,
        maxDepth: settings.limits.maxFolderDepth - 1,
        maxNodes: settings.limits.maxFolderDepth,
        maxMembers: settings.readBudget.folderMembers,
      })
    ).items;
    const standing = await tx.administration.standing({
      tenantId: settings.tenantId,
      ids: [...new Set(path.flatMap((folder) => folder.ownerIds))],
    });
    for (const folder of path) {
      if (
        folder.grants.some(
          (g) => g.role === "folder-owner" && g.principalType === "group",
        ) ||
        folder.ownerIds.some((owner) => {
          const stored = standing.get(owner);
          return !(
            stored?.eligibility === "ineligible" ||
            suspendedByAnother(stored, viewerId)
          );
        })
      )
        return undefined;
    }
    const target = path[0];
    if (target.id !== id || target.personalOwnerId) return undefined;
    return {
      id: target.id,
      name: target.name,
      formerOwners: target.owners.map((owner) => ({
        displayName: owner.displayName,
      })),
      etag: preconditions.aggregateEtag({
        tenantId: settings.tenantId,
        kind: "folder",
        id: target.id,
        version: String(target.version),
      }),
    };
  }
  /**
   * Administrator listing of orphaned team folders (see `orphanItem`), in
   * folder ID order, with the folder scan's look-ahead and examined-candidate
   * budget: no totals, and a continuation only when another orphan exists or
   * the budget stopped the page. Stored evidence only: no directory call per
   * row. Per administrator: a folder orphaned only by the viewer's own
   * suspensions is not listed for them (another administrator sees it). A
   * non-administrator gets `not-found`.
   */
  async function listOrphanedFolders({ actor, position = null, limit = 50 }) {
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100)
      throw new StoreError("invalid-input");
    if (position !== null) requireUuid(position);
    return store.read(async (tx) => {
      const state = await c.authenticate(tx, actor);
      const facts = await loadAdministrationFacts(tx, {
        tenantId: settings.tenantId,
        actor,
        now: state.now,
        action: "admin.orphan.list",
        authority: administrators,
        readBudget: state.readBudget,
      });
      const decision = evaluateAdministration({
        actor,
        action: "admin.orphan.list",
        facts,
        now: state.now,
      });
      if (!decision.allowed)
        throw new StoreError(
          decision.code === "authentication-required"
            ? decision.code
            : ["gate-closed", "forbidden"].includes(decision.code)
              ? "not-found"
              : "unavailable",
        );
      const reads = tx.readModels.withMetadataBudget({
          maxBytes: String(state.readBudget.metadataBytes),
        }),
        maxExamined = settings.readBudget.candidates * 4,
        items = [];
      let after = position,
        examined = 0,
        lastReturned = null,
        outcome = null;
      scanning: while (outcome === null) {
        if (examined >= maxExamined) {
          outcome = "budget";
          break;
        }
        const batch = await tx.administration.orphanCandidates({
          tenantId: settings.tenantId,
          viewerId: actor.id,
          after,
          limit: Math.min(limit + 1, 100, maxExamined - examined),
        });
        for (const id of batch.items) {
          let item;
          try {
            item = await orphanItem(tx, reads, id, actor.id);
          } catch (error) {
            if (examined > 0 && error?.code === "read-budget-exceeded") {
              outcome = "budget";
              break scanning;
            }
            throw error;
          }
          examined++;
          after = id;
          if (item === undefined) continue;
          if (items.length === limit) {
            outcome = "more";
            break scanning;
          }
          items.push(item);
          lastReturned = id;
        }
        if (batch.exhausted) outcome = "exhausted";
      }
      const policyVersion = String(tx.policyEpoch);
      if (outcome === "exhausted")
        return { items, nextPosition: null, exhausted: true, policyVersion };
      return {
        items,
        nextPosition: outcome === "more" ? lastReturned : after,
        exhausted: false,
        policyVersion,
      };
    });
  }
  /**
   * Moves a folder and everything inside it to the Trash (DELETE
   * /api/v1/folders/{id}; GitHub #16) in one exclusive policy transaction:
   * session recheck (refused during read-only grace before anything is
   * read), current manager authority (anyone else and an unknown folder:
   * `not-found`), the folder If-Match on the locked row
   * (`precondition-failed`), then `folder.delete` on the folder (a fixed
   * area folder `fixed-folder`, a Personal root `personal-root`) and on
   * every item inside it (`folder-trash.mjs`; any refusal is
   * `folder-blocked`, naming what blocks it, and writes nothing). The
   * folders' `folder.delete` audit rows and `folder.policy.changed` events,
   * the documents' `document.delete` audit rows and the version advances
   * commit together and advance the policy epoch. Returns `{}`: the folder
   * now answers only in the Trash (`GET /api/v1/deleted-folders/{id}`).
   */
  async function deleteFolder({ actor, folderId, ifMatch, requestId }) {
    requireUuid(folderId);
    preconditions.validateIfMatch(ifMatch);
    const audit = commandAudit(actor, FOLDER_DELETE_AUDIT_ACTION, requestId),
      changes = { catalog: false };
    const result = await store.transaction(
      async (tx) => {
        const state = await c.authenticate(tx, actor);
        // Only a current manager learns anything about the folder,
        // including that an ETag is stale or what it holds.
        await manager(tx, actor, folderId, state);
        const locked = await tx.folders.get(folderId, { lock: true });
        await c.refresh(tx, actor, state);
        // The row stays locked to the commit, so the matched version is the
        // one every write below advances.
        preconditions.requireIfMatch({
          ifMatch,
          tenantId: settings.tenantId,
          kind: "folder",
          id: folderId,
          lockedVersion: locked.version,
        });
        const resource = { kind: "folder", id: folderId },
          facts = await c.load(tx, actor, state, "folder.delete", resource),
          decision = evaluatePolicy({
            facts,
            actor,
            now: state.now,
            action: "folder.delete",
            resource,
          });
        if (["fixed-folder", "personal-root"].includes(decision.code))
          throw new StoreError(decision.code);
        requireDecision(decision);
        const moved = await trashFolderTree(tx, c, actor, state, {
          folderId,
          name: locked.name,
          requestId,
          // DG-150: the inbox entries of the withdrawn parts' drain.
          notices: config.partNotices ?? null,
          audit: {
            ...audit,
            details: { name: locked.name, parentId: locked.parentId },
          },
        });
        if (moved.catalog) changes.catalog = true;
        return {};
      },
      { policyMutation: true },
    );
    if (changes.catalog) catalogChanged();
    return result;
  }
  /**
   * Renames a folder (PATCH /api/v1/folders/{id}) in one transaction: session
   * recheck, current manager authority (`folder.manage`; anyone else and an
   * unknown folder: `not-found`), the folder If-Match on the locked row
   * (`precondition-failed`), then a Personal root is refused
   * (`personal-root`). The new name, the `folder.rename` audit row and the
   * version advance commit together. No policy changes, so no epoch advance
   * and no event. Returns the folder and its new ETag.
   */
  async function rename({ actor, folderId, input, ifMatch, requestId }) {
    validateRequest("RenameFolder", input);
    requireUuid(folderId);
    preconditions.validateIfMatch(ifMatch);
    const audit = commandAudit(actor, FOLDER_RENAME_AUDIT_ACTION, requestId);
    return store.transaction(async (tx) => {
      const state = await c.authenticate(tx, actor);
      const { facts } = await manager(tx, actor, folderId, state);
      const locked = await tx.folders.get(folderId, { lock: true });
      await c.refresh(tx, actor, state);
      const expectedVersion = preconditions.requireIfMatch({
        ifMatch,
        tenantId: settings.tenantId,
        kind: "folder",
        id: folderId,
        lockedVersion: locked.version,
      });
      if (locked.slot != null) throw new StoreError("fixed-folder");
      if (locked.personalOwnerId != null) throw new StoreError("personal-root");
      // DG-260: a project folder's name is its project's `name` (RS-22 §5).
      if (await tx.projects.inFolder(folderId))
        throw new StoreError("project-rename");
      // DG-256: a product folder's name is its product's `name` (RS-22 §5).
      if (tx.products && (await tx.products.inFolder(folderId)))
        throw new StoreError("product-rename");
      const value = await tx.folders.rename({
        id: folderId,
        expectedVersion,
        name: input.name,
        audit: { ...audit, details: { name: input.name, was: locked.name } },
      });
      return {
        value: folderDto(value, facts, actor, state.now),
        etag: preconditions.aggregateEtag({
          tenantId: settings.tenantId,
          kind: "folder",
          id: value.id,
          version: value.version,
        }),
      };
    });
  }
  const preparedAssignments = new WeakMap();
  async function checkSharedOwner(tx, actor, documentId) {
    const state = await c.authenticate(tx, actor),
      facts = await c.load(tx, actor, state, "document.read", {
        kind: "document",
        id: documentId,
      });
    const d = facts.documents[documentId];
    if (d.visibility !== "shared") throw new StoreError("not-found");
    // DG-276: a folder owner, or the document's own owner who can still read the folder.
    requireDecision(
      authorizeOwnerChange({ actor, documentId, facts, now: state.now }),
      { refusal: () => ownedRefusal(facts, "document.access", documentId) },
    );
    return { state, facts };
  }
  /** The trusted import seam's owner assignment: a folder manager's (DG-73). */
  async function prepareOwnerAssignment({ actor, folderId, owner }) {
    validateRequest("OwnerSelection", owner);
    requireUuid(folderId);
    await precheck(actor, folderId);
    return prepareAssignee({ actor, folderId, owner });
  }
  /**
   * The assignee's directory evidence, after the caller's authority was checked
   * (`precheck` for the import seam, `checkSharedOwner` for setDocumentOwner).
   */
  async function prepareAssignee({ actor, folderId, owner }) {
    validateRequest("OwnerSelection", owner);
    requireUuid(folderId);
    const evidence = await inspectSelections([owner], []),
      handle = Object.freeze({});
    preparedAssignments.set(handle, {
      actorId: actor.id,
      sessionId: actor.sessionId,
      sessionVersion: actor.sessionVersion,
      identityVersion: actor.identityVersion,
      folderId,
      owner: { ...owner },
      evidence,
    });
    return handle;
  }
  /**
   * DG-257, DG-262: the Atlas subject IDs, in order, of people chosen from
   * the directory (`OwnerSelection`s) for a file that names people (a
   * product's people, a project's contributors and owner). Resolved exactly
   * as an owner assignment (`prepareAssignee`, then `mappings`): another
   * tenant is `invalid-input`; a person the directory refuses, suspended in
   * Atlas or whose invitation lapsed is `not-found`; an eligible person who
   * never signed in becomes a subject here, as contract "Safe read scopes"
   * allows. The caller's own selection takes the evidence their request was
   * authenticated with. The caller checks its own authority first, so a
   * caller without it causes no directory work. Internal: no transport
   * calls it.
   */
  async function selectedSubjects({ actor, selections }) {
    if (!Array.isArray(selections) || selections.length > 100)
      throw new StoreError("invalid-input");
    for (const selection of selections)
      validateRequest("OwnerSelection", selection);
    if (selections.length === 0) return [];
    const evidence = await inspectSelections(selections, [], null, actor);
    return store.transaction(async (tx) => {
      const state = await c.authenticate(tx, actor);
      const ids = [];
      for (const selection of selections) {
        const key = JSON.stringify([selection.type, selection.objectId]);
        const { ownerIds } = await mappings(
          tx,
          new Map([[key, evidence.get(key)]]),
          [selection],
          [],
          state.now,
        );
        ids.push(ownerIds[0]);
      }
      return ids;
    });
  }
  /**
   * The one place that changes a document's owner (DG-73). Every owner change
   * (the mounted `setDocumentOwner` command and the trusted import seam
   * `ownerAssignments.apply`) runs here, inside the caller's exclusive policy
   * transaction (`{policyMutation:true}`), with exactly:
   * - one authority check: the owner-change precheck (a folder manager, or
   *   since DG-276 the document's own owner; the import seam: a folder
   *   manager), so a caller without authority causes no directory work, then
   *   the `document.owner.manage` decision over facts reloaded with the fresh
   *   assignee evidence;
   * - one precondition: the document If-Match against the locked row;
   * - one audit record: action `document.owner.manage` at the document's new
   *   version, details `{ownerId, was}` (subject IDs, no directory data);
   * - one `document.changed` event, delivered only to current readers of the
   *   document (event-services.mjs), and one policy-epoch advance, which
   *   invalidates every policy-bound cursor and cache.
   * Unknown, deleted, private and unreadable documents are all `not-found`.
   */
  async function changeDocumentOwner(
    tx,
    { actor, documentId, prepared, ifMatch, requestId },
  ) {
    requireUuid(documentId);
    preconditions.validateIfMatch(ifMatch);
    const saved = preparedAssignments.get(prepared);
    if (
      !saved ||
      saved.actorId !== actor.id ||
      saved.sessionId !== actor.sessionId ||
      saved.sessionVersion !== actor.sessionVersion ||
      saved.identityVersion !== actor.identityVersion
    )
      throw new StoreError("invalid-input");
    const audit = commandAudit(actor, "document.owner.manage", requestId),
      { state, facts: before } = await checkSharedOwner(tx, actor, documentId);
    if (before.documents[documentId].folderId !== saved.folderId)
      throw new StoreError("not-found");
    // DG-574: the owner of its charts is always its own.
    const owned = await ownedChartsOf(tx, before.documents[documentId]);
    const locked = await lockDocument(tx, documentId, owned);
    await c.refresh(tx, actor, state);
    const expectedVersion = preconditions.requireIfMatch({
      ifMatch,
      tenantId: settings.tenantId,
      kind: "document",
      id: documentId,
      lockedVersion: locked.version,
    });
    const selected = await mappings(
        tx,
        saved.evidence,
        [saved.owner],
        [],
        state.now,
      ),
      operation = { ownerId: selected.ownerIds[0] };
    const facts = await c.load(
      tx,
      actor,
      state,
      "document.owner.manage",
      { kind: "document", id: documentId },
      operation,
      selected.assignmentEvidence,
    );
    c.decide(
      facts,
      actor,
      state.now,
      "document.owner.manage",
      { kind: "document", id: documentId },
      operation,
    );
    const change = {
      ownerId: operation.ownerId,
      tenantId: settings.tenantId,
      audit: {
        ...audit,
        details: { ownerId: operation.ownerId, was: locked.ownerId },
      },
    };
    const value = await tx.documents.setSharedOwner({
      id: documentId,
      expectedVersion,
      ...change,
    });
    await reownOwned(tx, { parentId: documentId, ids: owned, ...change });
    return {
      value: authoringDto(await withOwner(tx, settings.tenantId, value)),
      etag: preconditions.aggregateEtag({
        tenantId: settings.tenantId,
        kind: "document",
        id: documentId,
        version: value.version,
      }),
    };
  }
  /**
   * DG-301: one document's own sharing. `assetSharer` loads the document's
   * facts and asks the policy who may change its sharing (an owner of its
   * folder, or a Co-owner through its own grants). Anyone else gets
   * `not-found`, as for every folder command; a private copy and a document
   * in a curated area (Public, the Catalog, DG-320 the Design area) refuse
   * asset grants with `asset-grants-refused` and its `reason`, told only to
   * whoever could otherwise manage the document.
   */
  async function assetSharer(tx, actor, documentId, authenticated, grants) {
    const state = authenticated ?? (await c.authenticate(tx, actor)),
      facts = await c.load(tx, actor, state, "document.read", {
        kind: "document",
        id: documentId,
      }),
      d = facts.documents[documentId];
    if (!d || d.deletedAt != null) throw new StoreError("not-found");
    const decision = authorizeAssetSharing({
      actor,
      documentId,
      facts,
      now: state.now,
      ...(grants === undefined ? {} : { grants }),
    });
    if (decision.code === "gate-closed") {
      const error = new StoreError("asset-grants-refused");
      const root = areaRootSlot(facts, d.folderId);
      error.reason =
        d.visibility !== "shared"
          ? "private-copy"
          : root === "catalog-root"
            ? "catalog"
            : root === DESIGN_ROOT_SLOT
              ? "design"
              : "public";
      throw error;
    }
    if (decision.code === "invalid-scope")
      throw new StoreError("invalid-input");
    requireDecision(decision, {
      refusal: () => ownedRefusal(facts, "document.access", documentId),
    });
    return { state, facts, d, manages: decision.manages };
  }
  /**
   * The slot of the curated root above `folderId` in the loaded facts (its
   * root or below it), or null. DG-299: the Catalog's root carries slot
   * `catalog-root` (migration 064 renamed the former Public › Catalog's
   * `public-catalog`); DG-320: the Design root carries `design-root`.
   */
  function areaRootSlot(facts, folderId) {
    const seen = new Set();
    for (
      let id = folderId;
      id && !seen.has(id);
      id = facts.folders[id]?.parentId
    ) {
      seen.add(id);
      const slot = facts.folders[id]?.slot;
      if (slot === "catalog-root" || slot === DESIGN_ROOT_SLOT) return slot;
    }
    return null;
  }
  /** The document's sharing version (`asset_access`; 1 before any change). */
  async function assetAccessVersion(tx, documentId) {
    const row = (
      await tx.query("SELECT version FROM asset_access WHERE document_id=$1", [
        documentId,
      ])
    ).rows[0];
    return row ? String(row.version) : "1";
  }
  const assetAccessEtag = (documentId, version) =>
    preconditions.aggregateEtag({
      tenantId: settings.tenantId,
      kind: "asset-access",
      id: documentId,
      version,
    });
  /** `AssetGrant` DTOs of `grants` (facts shape), display names resolved. */
  async function assetGrantDtos(tx, state, grants, evidence) {
    const reads = tx.readModels.withMetadataBudget({
        maxBytes: state.readBudget.metadataBytes,
      }),
      items = [];
    for (const g of grants) {
      let displayName,
        subjectId = null;
      if (g.principal.type === "user") {
        const subject = await reads.subjects.findByObject({
          tenantId: settings.tenantId,
          objectId: g.principal.objectId,
        });
        if (!subject) throw new StoreError("unavailable");
        displayName = subject.displayName;
        subjectId = subject.id;
      } else if (g.principal.type === EVERYONE_SIGNED_IN) {
        displayName = EVERYONE_SIGNED_IN_NAME;
      } else {
        const e = evidence.get(JSON.stringify(["group", g.principal.objectId]));
        fresh(e, g.principal, settings.tenantId, state.now);
        displayName = e.displayName;
      }
      const dto = {
        id: g.id,
        role: ASSET_ROLE_OUT[g.role],
        principal: projectPrincipalDisplay({
          ...g.principal,
          displayName,
          subjectId,
        }),
      };
      validateManagedModel("Grant", dto);
      items.push(dto);
    }
    return items;
  }
  /**
   * DG-506: `inheritedFolderGrants` of `folderId` in `facts` (`includeOwn`
   * for a document's folder), refused `unavailable` on malformed facts (the
   * same facts the caller's access was just decided on). Past the 1000 rows
   * a GrantPage carries, `inherited` is null: the page leaves the field out
   * rather than refuse a request that worked before the rows were listed.
   */
  function inheritedOf(facts, folderId, includeOwn) {
    const found = inheritedFolderGrants({ facts, folderId, includeOwn });
    requireDecision(found);
    return found.inherited.length > 1000
      ? { ...found, inherited: null }
      : found;
  }
  /** DG-506: the group rows of `rows` whose group `known` (grants) does not name. */
  function groupsBeyond(rows, known) {
    const named = new Set(
      known
        .filter((g) => g.principal.type === "group")
        .map((g) => g.principal.objectId),
    );
    return rows.filter(
      (r) => r.principal.type === "group" && !named.has(r.principal.objectId),
    );
  }
  /**
   * DG-506: directory evidence for the groups only a folder above names
   * (`rows`, `inheritedOf`; those `known` names are inspected with the
   * caller's own selections, unchanged). A display read that never refuses
   * the request: a group the directory refuses or answers malformed, and
   * every group past the first 100, is left out (no entry, so
   * `inheritedField` drops its row); any other failure (an outage, the
   * deadline) answers null and the page leaves `inherited` out.
   */
  async function inspectInheritedGroups(rows, known) {
    const selections = new Map();
    for (const r of rows === null ? [] : groupsBeyond(rows, known)) {
      if (selections.size === 100) break;
      selections.set(JSON.stringify(["group", r.principal.objectId]), {
        ...r.principal,
      });
    }
    if (!selections.size) return new Map();
    let found;
    try {
      found = await boundedInspection(selections, async (p, budget) => {
        let e;
        try {
          e = await directory.inspectGroup(p.objectId, budget);
        } catch (error) {
          if (
            error instanceof IdentityError &&
            error.code === "authentication-required"
          )
            return null;
          throw error;
        }
        try {
          fresh(e, p, settings.tenantId, clock());
        } catch {
          return null;
        }
        return e;
      });
    } catch {
      return null;
    }
    for (const [key, e] of found) if (e === null) found.delete(key);
    return found;
  }
  /**
   * The `PrincipalDisplay` of a stored grant principal: a person's Atlas
   * name and subject, a group's name from fresh directory `evidence`, or
   * Everyone signed in.
   */
  async function principalDisplay(reads, state, principal, evidence) {
    let displayName,
      subjectId = null;
    if (principal.type === "user") {
      const subject = await reads.subjects.findByObject({
        tenantId: settings.tenantId,
        objectId: principal.objectId,
      });
      if (!subject) throw new StoreError("unavailable");
      displayName = subject.displayName;
      subjectId = subject.id;
    } else if (principal.type === EVERYONE_SIGNED_IN) {
      displayName = EVERYONE_SIGNED_IN_NAME;
    } else {
      const e = evidence.get(JSON.stringify(["group", principal.objectId]));
      fresh(e, principal, settings.tenantId, state.now);
      displayName = e.displayName;
    }
    return projectPrincipalDisplay({ ...principal, displayName, subjectId });
  }
  /**
   * DG-506: the `inherited` field of a GrantPage, `{inherited}` or `{}`.
   * `rows` (`inheritedOf`) are shown with names as for the own grants:
   * `evidence` holds the groups the own grants name, `above` the groups
   * only a folder above names (`inspectInheritedGroups`). A row that cannot
   * be shown (a group without fresh evidence, a person without an Atlas
   * subject) is left out; null `rows` or `above`, or a read past the
   * request's budget, leave the field out. Display only: it never refuses
   * the request. The folder a row comes through is named only when `actor`
   * may read it (`effectiveFolderAccess` on the same facts).
   */
  async function inheritedField(
    reads,
    state,
    actor,
    facts,
    rows,
    evidence,
    above,
  ) {
    if (rows === null || above === null) return {};
    const names = new Map(),
      items = [];
    try {
      for (const row of rows) {
        let displayName,
          subjectId = null;
        if (row.principal.type === "user") {
          const subject = await reads.subjects.findByObject({
            tenantId: settings.tenantId,
            objectId: row.principal.objectId,
          });
          if (!subject) continue;
          displayName = subject.displayName;
          subjectId = subject.id;
        } else if (row.principal.type === EVERYONE_SIGNED_IN) {
          displayName = EVERYONE_SIGNED_IN_NAME;
        } else {
          const key = JSON.stringify(["group", row.principal.objectId]),
            e = evidence.get(key) ?? above.get(key);
          try {
            fresh(e, row.principal, settings.tenantId, state.now);
          } catch {
            continue;
          }
          displayName = e.displayName;
        }
        if (!names.has(row.throughId))
          names.set(
            row.throughId,
            effectiveFolderAccess({
              actor,
              folderId: row.throughId,
              facts,
              now: state.now,
            }).allowed
              ? facts.folders[row.throughId].name
              : null,
          );
        const dto = {
          principal: projectPrincipalDisplay({
            ...row.principal,
            displayName,
            subjectId,
          }),
          role: row.role,
          through: { folderId: row.throughId, name: names.get(row.throughId) },
        };
        validateManagedModel("InheritedGrant", dto);
        items.push(dto);
      }
    } catch (error) {
      // The metadata budget is counted before and after its reads, in this
      // process: past it the transaction is intact and only the field goes.
      if (error?.code === "read-budget-exceeded") return {};
      throw error;
    }
    return { inherited: items };
  }
  /**
   * DG-506: the `inherited` and `generalAccess` of a document's GrantPage:
   * its folder's own grants and the rows its folder inherits
   * (`inheritedField`; `above` is the answer of `inspectInheritedGroups`), and
   * "everyone" or "parent" from `grants` (its own); neither field is
   * listed inside Public, the Catalog or Design.
   */
  async function assetInherited(
    tx,
    state,
    actor,
    facts,
    documentId,
    grants,
    evidence,
    above,
  ) {
    const found = inheritedOf(
      facts,
      facts.documents[documentId].folderId,
      true,
    );
    const reads = tx.readModels.withMetadataBudget({
      maxBytes: state.readBudget.metadataBytes,
    });
    return {
      ...(await inheritedField(
        reads,
        state,
        actor,
        facts,
        found.inherited,
        evidence,
        above,
      )),
      ...(found.curated
        ? {}
        : { generalAccess: documentGeneralAccess(grants) }),
    };
  }
  /**
   * DG-506: the SetGrants `input` with `generalAccess` resolved into the
   * `accessMode` and `grants` it stands for on `folder` (its current access
   * mode and parent), or `input` as sent when it names `accessMode`.
   * Exactly one of the two (else `invalid-input`); refused
   * `general-access-refused` inside Public, the Catalog or Design
   * (`facts`) and for "parent" on a folder without one.
   */
  function resolveGeneralAccess(input, folder, facts) {
    if (
      (input.accessMode === undefined) ===
      (input.generalAccess === undefined)
    )
      throw new StoreError("invalid-input");
    if (input.generalAccess === undefined) return input;
    const refused = (reason) =>
      Object.assign(new StoreError("general-access-refused"), { reason });
    // DG-506: only whether the folder is curated, never the rows (however
    // many grants the folders above carry).
    const boundary = curatedBoundary({ facts, folderId: folder.id });
    requireDecision(boundary);
    if (boundary.curated) throw refused("curated");
    const derived = applyGeneralAccess({
      generalAccess: input.generalAccess,
      accessMode: folder.accessMode,
      parentId: folder.parentId,
      tenantId: settings.tenantId,
      grants: input.grants,
    });
    if (derived === null) throw refused("no-parent");
    const resolved = { ...input, ...derived };
    delete resolved.generalAccess;
    return resolved;
  }
  /**
   * Maps inspected asset grant selections to Atlas subjects inside the
   * deciding transaction, as `mappings` does for a folder (a person
   * suspended in Atlas or refused by the directory is `not-found`, unless
   * the grant keeps exactly what they already hold), but with no owners.
   */
  async function assetMappings(tx, evidence, grants, now, current) {
    for (const [key, e] of evidence) {
      const [type, objectId] = JSON.parse(key);
      fresh(
        e,
        { type, objectId, tenantId: settings.tenantId },
        settings.tenantId,
        now,
      );
      if (type !== "user") continue;
      if (e.eligible === false) throw new StoreError("not-found");
      const subject = await tx.subjects.upsert({
        tenantId: settings.tenantId,
        objectId,
        displayName: e.displayName,
        identityProvider,
      });
      await requireActiveInvitation(tx, subject.id, e);
      if (subject.suspendedAt != null) {
        const proposed = grants.find(
          (g) =>
            g.principal.type === "user" && g.principal.objectId === objectId,
        );
        const kept = current.some(
          (g) =>
            g.principal.type === "user" &&
            g.principal.objectId === objectId &&
            g.role === proposed?.role,
        );
        if (!kept) throw new StoreError("not-found");
      }
    }
  }
  /**
   * Replaces a document's own grants (already decided): keeps the ID of each
   * principal that stays, changes a role in place, removes and adds the
   * rest, and moves the sharing version on. Returns the new grants (facts
   * shape) and version.
   */
  async function replaceAssetGrants(tx, documentId, current, grants) {
    tx.policyWrite();
    const key = (p) => JSON.stringify([p.type, p.objectId]),
      before = new Map(current.map((g) => [key(g.principal), g])),
      after = [];
    const wanted = new Set(grants.map((g) => key(g.principal)));
    for (const [k, g] of before)
      if (!wanted.has(k))
        await tx.query(
          "DELETE FROM asset_grants WHERE id=$1 AND document_id=$2",
          [g.id, documentId],
        );
    for (const g of grants) {
      const old = before.get(key(g.principal));
      if (!old) {
        const id = randomUUID();
        await tx.query(
          "INSERT INTO asset_grants (id,document_id,tenant_id,principal_type,object_id,role) VALUES ($1,$2,$3,$4,$5,$6)",
          [
            id,
            documentId,
            settings.tenantId,
            g.principal.type,
            g.principal.objectId,
            g.role,
          ],
        );
        after.push({ id, role: g.role, principal: { ...g.principal } });
        continue;
      }
      if (old.role !== g.role)
        await tx.query("UPDATE asset_grants SET role=$2 WHERE id=$1", [
          old.id,
          g.role,
        ]);
      after.push({ id: old.id, role: g.role, principal: { ...old.principal } });
    }
    const version = (
      await tx.query(
        "INSERT INTO asset_access (document_id,tenant_id,version) VALUES ($1,$2,2) ON CONFLICT (document_id) DO UPDATE SET version=asset_access.version+1, updated_at=clock_timestamp() RETURNING version",
        [documentId, settings.tenantId],
      )
    ).rows[0].version;
    return { grants: after, version: String(version) };
  }
  /**
   * Sends the prepared sharing messages one by one under the sharing email
   * limit (`limitKey` names the folder or the document), and audits the
   * count once anything was sent. Shared by folder and asset sharing.
   */
  async function deliverShareMessages({
    actor,
    recipients,
    messages,
    limitKey,
    audit,
    resourceId,
    keep,
  }) {
    const items = [];
    let sent = 0,
      stopped = false,
      // Whether any email may have left: sent, or an outcome Graph did not
      // settle (DG-504: a keyed request then keeps its claim).
      maybe = false;
    for (const [index, { objectId }] of recipients.entries()) {
      const release = stopped
        ? null
        : shareLimit.reserve({
            administrator: actor.id,
            invitee: `${limitKey}:${objectId}`,
          });
      if (!release) {
        items.push({ objectId, status: "not-sent" });
        continue;
      }
      let outcome;
      try {
        outcome = await sendThroughMail(mailer, {
          from: senderFor(mailer, actor.id),
          to: { objectId },
          message: messages[index],
        });
      } catch (error) {
        if (error?.code === "consent-required") {
          release();
          if (sent === 0) throw maybe ? error : unsent(error);
        } else maybe = true;
        // Otherwise unknown whether it left: the reservation stays taken.
        stopped = true;
        items.push({ objectId, status: "not-sent" });
        continue;
      }
      if (outcome?.status === "sent") {
        sent += 1;
        maybe = true;
        items.push({ objectId, status: "sent" });
        continue;
      }
      const status = MAIL_OUTCOMES.has(outcome?.status)
        ? outcome.status
        : "invalid";
      if (status !== "uncertain") release();
      else maybe = true;
      if (MAIL_OUTAGES.has(status)) stopped = true;
      items.push({ objectId, status: "not-sent" });
    }
    const value = validateManagedModel("ShareEmailResult", { items });
    // DG-504: a keyed request stores its answer before the audit write.
    if (maybe && keep) await keep(value);
    // The audit write is gated like every write. If the caller lost
    // access while Graph was sending, the gate refuses and the emails go
    // unaudited here (they stay in the sender's Sent Items).
    if (sent > 0)
      await store.transaction(async (tx) => {
        await c.authenticate(tx, actor);
        await tx.audit.append({ ...audit, resourceId, details: { sent } });
      });
    return { value, sent: maybe };
  }
  return {
    /**
     * People a folder publication is limited to (owner request 2026-11-06),
     * chosen by directory object ID from the people search, which names no
     * Atlas account. `inspect` asks the directory about each of them before
     * the transaction, exactly as a sharing change does; `map`, inside the
     * deciding transaction, makes each eligible person an Atlas subject (as
     * a grant would) and answers their subjects in the same order. Someone
     * the directory refuses, or whose invitation was cancelled, is
     * `not-found`.
     */
    people: {
      inspect: (objectIds) =>
        inspectSelections(
          objectIds.map((objectId) => ({
            type: "user",
            tenantId: settings.tenantId,
            objectId,
          })),
          [],
        ),
      async map(tx, evidence, objectIds, now) {
        const subjects = [];
        for (const objectId of objectIds) {
          const e = evidence.get(JSON.stringify(["user", objectId]));
          if (!e || e.eligible === false) throw new StoreError("not-found");
          fresh(
            e,
            { type: "user", objectId, tenantId: settings.tenantId },
            settings.tenantId,
            now,
          );
          const subject = await tx.subjects.upsert({
            tenantId: settings.tenantId,
            objectId,
            displayName: e.displayName,
            identityProvider,
          });
          await requireActiveInvitation(tx, subject.id, e);
          subjects.push(subject);
        }
        return subjects;
      },
    },
    /**
     * CreateFolder. `idempotencyKey` (DG-504; HTTP and MCP): the same key with
     * the same request answers `{ replayedFolderId }` instead of creating a
     * second folder, looked up before any directory work and again behind
     * the key's lock in the writing transaction; the caller reads that
     * folder as the person (a folder they can no longer read is
     * `not-found`). The same key with another request is
     * `idempotency-conflict`.
     */
    create: async ({ idempotencyKey, ...input }) => {
      const retry = requestKeys.retry(
        input.actor,
        FOLDER_CREATE_OPERATION,
        idempotencyKey,
        { input: input.input },
      );
      if (retry) {
        const earlier = await store.read(async (tx) => {
          await c.authenticate(tx, input.actor, { effect: "mutation" });
          return requestKeys.earlier(tx, retry, { lock: false });
        });
        if (earlier) return { replayedFolderId: earlier.folderId };
      }
      return policyMutation({ ...input, retry }, true);
    },
    setGrants: (input) => policyMutation(input, false),
    /**
     * DG-260: creates a project folder `name` in `parentId` with the caller
     * as its only owner (and the matching user `folder-owner` grant), under
     * the ordinary `folder.create` rules, then runs `within(tx, { state,
     * folder })` in the same policy transaction: it places the project file
     * and returns `{ value, etag }`, whose `value` fields join `folder`.
     * Internal: only createProject (project-services.mjs) calls it; it alone
     * may create directly in Public › Projects.
     */
    createProjectFolder({ actor, parentId, name, requestId, within }) {
      return policyMutation(
        {
          actor,
          input: personalDefaultOwners(
            { parentId, name, accessMode: "inherited", grants: [] },
            actor,
            settings.tenantId,
          ),
          requestId,
          project: { within },
        },
        true,
      );
    },
    /**
     * The actor's Personal root, provisioned on first need. Returns
     * `{value:Folder,etag,created}`; see `ensurePersonalRoot`.
     */
    ensurePersonalRoot: (input) => ensurePersonalRoot(c, input),
    /**
     * The actor's Personal area (DG-126), free-form since DG-297:
     * `{value,etag,created}`; see `ensurePersonalArea`.
     */
    ensurePersonalArea: (input) => ensurePersonalArea(c, input),
    /**
     * The Public area, provisioned by an administrator on first need
     * (DG-126): `{value,etag,created,children:{[slot]:Folder}}`; anyone else
     * gets an existing complete area or `forbidden`. See `ensurePublicArea`.
     */
    ensurePublicArea: (input) => ensurePublicArea(c, administrators, input),
    ensureCatalogArea: (input) => ensureCatalogArea(c, administrators, input),
    /**
     * The Design area (DG-320), provisioned by an administrator on first
     * need: `{value,etag,created,children:{[slot]:Folder}}`; see
     * `ensureDesignArea`.
     */
    ensureDesignArea: (input) => ensureDesignArea(c, administrators, input),
    reassignOrphanOwner,
    /**
     * Orphaned team folders for administrators: internal page
     * `{items,nextPosition,exhausted,policyVersion}` of
     * `{id,name,formerOwners:[{displayName}],etag}`.
     */
    listOrphanedFolders,
    async setDocumentOwner({ actor, documentId, input, ifMatch, requestId }) {
      validateRequest("SetDocumentOwner", input);
      requireUuid(documentId);
      preconditions.validateIfMatch(ifMatch);
      commandAudit(actor, "document.owner.manage", requestId);
      const preflight = await store.read((tx) =>
        checkSharedOwner(tx, actor, documentId),
      );
      const before = preflight.facts.documents[documentId];
      // checkSharedOwner above is the authority check (a folder manager or,
      // DG-276, the document's own owner).
      const prepared = await prepareAssignee({
        actor,
        folderId: before.folderId,
        owner: input.owner,
      });
      const changed = await store.transaction(
        (tx) =>
          changeDocumentOwner(tx, {
            actor,
            documentId,
            prepared,
            ifMatch,
            requestId,
          }),
        { policyMutation: true },
      );
      // DG-276: the new owner hears of it in the inbox, after the commit; a
      // failed delivery never fails the change. The If-Match held, so the
      // preflight read the owner the change replaced.
      const ownerId = changed.value.ownerId;
      if (notifier && ownerId !== actor.id && ownerId !== before.ownerId)
        await notifier.deliver({
          event: "owner-handover",
          actorId: actor.id,
          documentId,
          recipientIds: [ownerId],
        });
      return changed;
    },
    /**
     * DG-276 GET /documents/{id}/owner: `{value:{documentId, ownerId}, etag}`
     * (the document ETag setDocumentOwner needs) for whoever may change the
     * owner: a folder manager or the document's own owner. In Public that
     * owner is only a reader, whom the authoring read refuses. Anyone else,
     * and a private, deleted or unknown document, is `not-found`.
     */
    async getDocumentOwner({ actor, documentId }) {
      requireUuid(documentId);
      return store.read(async (tx) => {
        const { facts } = await checkSharedOwner(tx, actor, documentId);
        const d = facts.documents[documentId];
        return {
          value: { documentId, ownerId: d.ownerId },
          etag: preconditions.aggregateEtag({
            tenantId: settings.tenantId,
            kind: "document",
            id: documentId,
            version: d.version,
          }),
        };
      });
    },
    // Internal trusted composition seam. No transport accepts a prepared handle.
    ownerAssignments: {
      prepare: prepareOwnerAssignment,
      apply: changeDocumentOwner,
    },
    // Internal seam (DG-257, DG-262): people chosen from the directory as
    // Atlas subject IDs; see `selectedSubjects`.
    selectedSubjects,
    /**
     * DG-132 POST /folders/{folderId}/grants/preview: whether saving `input`
     * (SetGrants) would lock people out of diagrams that use a diagram or
     * component in the folder or below. A current manager only (else
     * not-found, as every folder command); nothing changes and nothing but
     * the one boolean is told. setGrants decides again in its own
     * transaction.
     */
    async previewGrants({ actor, folderId, input }) {
      requireUuid(folderId);
      validateRequest("SetGrants", input);
      return store.read(async (tx) => {
        const { facts } = await manager(tx, actor, folderId);
        // DG-506: a General access choice previews what it stands for.
        input = resolveGeneralAccess(input, facts.folders[folderId], facts);
        const value = {
          locksOutDiagramUsers: await computeLockout(tx, settings.tenantId, {
            kind: "access",
            folderId,
            accessMode: input.accessMode,
            grants: input.grants,
          }),
        };
        validateManagedModel("GrantsPreview", value);
        return { value };
      });
    },
    /**
     * GET /folders/{folderId}/grants for a current folder manager:
     * `{items, inherited, generalAccess?}` (the GrantPage fields but its
     * cursor). DG-506: `inherited` are the grants of the folders above it on
     * the policy walk (`inheritedFolderGrants`); `generalAccess` is read
     * from the stored access mode and grants. Inside Public, the Catalog and
     * Design no row is inherited and there is no General access.
     */
    async inspectGrants({ actor, folderId }) {
      requireUuid(folderId);
      const before = await precheck(actor, folderId),
        groups = before.facts.grants[folderId].filter(
          (g) => g.principal.type === "group",
        );
      const evidence = await inspectSelections([], groups);
      // DG-506: the groups only a folder above names, for display only
      // (never refuses the request, `inspectInheritedGroups`).
      const above = await inspectInheritedGroups(
        inheritedOf(before.facts, folderId, false).inherited,
        groups,
      );
      return store.read(async (tx) => {
        const { facts, state } = await manager(tx, actor, folderId);
        if (facts.policyVersion !== before.facts.policyVersion)
          throw new StoreError("stale-base");
        const reads = tx.readModels.withMetadataBudget({
            maxBytes: state.readBudget.metadataBytes,
          }),
          items = [];
        for (const g of facts.grants[folderId]) {
          const principal = await principalDisplay(
              reads,
              state,
              g.principal,
              evidence,
            ),
            dto = { id: g.id, role: g.role, principal };
          validateManagedModel("Grant", dto);
          items.push(dto);
        }
        const found = inheritedOf(facts, folderId, false),
          folder = facts.folders[folderId];
        return {
          items,
          ...(await inheritedField(
            reads,
            state,
            actor,
            facts,
            found.inherited,
            evidence,
            above,
          )),
          ...(found.curated
            ? {}
            : {
                generalAccess: folderGeneralAccess({
                  accessMode: folder.accessMode,
                  grants: facts.grants[folderId],
                }),
              }),
        };
      });
    },
    /**
     * Sharing email (owner decision 2026-10-11, DG-133): after saving a
     * folder's sharing, its manager has Atlas email the people they added,
     * from the manager's own mailbox (delegated Microsoft Graph Mail.Send).
     * `input` is `ShareEmailRequest`: 1-30 distinct people of this tenant,
     * each holding a direct user grant on the folder now, never the caller
     * or the owner of the Personal area the folder is in (`conflict`
     * otherwise; nothing is sent). The message is fixed (atlas-email.mjs)
     * and names the caller, the folder, the person's role and where they
     * find it; the address comes from the directory. Each person gets
     * `sent` or `not-sent`: not sent when the limit for them is taken (one
     * per person and folder per 10 minutes, 30 per caller per hour), when
     * the directory has no address or Microsoft refuses, or after an outage
     * (the rest are then not attempted). `consent-required` (403) when
     * Microsoft has not allowed Atlas to send for the caller and nothing was
     * sent yet. Without a mail-capable directory or origin, or when the
     * message cannot be built, every person is `not-sent` (still 200).
     * Returns `{value:ShareEmailResult}`; audited `folder.share-email` with
     * the count only (no names, message or address) once anything was sent.
     */
    async sendShareEmail({
      actor,
      folderId,
      input,
      requestId,
      idempotencyKey,
    }) {
      requireUuid(folderId);
      validateRequest("ShareEmailRequest", input);
      const audit = commandAudit(actor, SHARE_EMAIL_AUDIT_ACTION, requestId);
      const wanted = input.recipients.map((r) => {
        if (r.tenantId !== settings.tenantId)
          throw new StoreError("invalid-input");
        return requireUuid(r.objectId);
      });
      if (new Set(wanted).size !== wanted.length)
        throw new StoreError("invalid-input");
      // Sending is an effect: refused during directory-outage grace
      // (session-read-only) before anything leaves.
      const target = await store.read(async (tx) => {
        const state = await c.authenticate(tx, actor, { effect: "mutation" });
        const { facts } = await manager(tx, actor, folderId, state);
        const area = await tx.readModels.folders.areaRoot({
          tenantId: settings.tenantId,
          id: folderId,
          maxDepth: settings.limits.maxFolderDepth - 1,
        });
        const areaOwner =
          area.personalOwnerId === null
            ? null
            : (
                await tx.readModels.subjects.get({
                  tenantId: settings.tenantId,
                  id: area.personalOwnerId,
                })
              )?.objectId;
        const recipients = wanted.map((objectId) => {
          const grant = facts.grants[folderId].find(
            (g) =>
              g.principal.type === "user" &&
              g.principal.tenantId === settings.tenantId &&
              g.principal.objectId === objectId,
          );
          if (!grant || objectId === actor.objectId || objectId === areaOwner)
            throw new StoreError("conflict");
          return { objectId, role: grant.role };
        });
        const sharer = await tx.readModels.subjects.get({
          tenantId: settings.tenantId,
          id: actor.id,
        });
        if (!sharer) throw new StoreError("not-found");
        return {
          recipients,
          sharerName: sharer.displayName,
          folderName: facts.folders[folderId].name,
          place: area.slot === "public-root" ? "public" : "shared",
        };
      });
      // Email not available here (no mail-capable directory or origin), or
      // a message that cannot be built: every person is not sent. That is a
      // deployment state, not a server fault, so the answer is still 200.
      const notSent = () => ({
        value: validateManagedModel("ShareEmailResult", {
          items: target.recipients.map(({ objectId }) => ({
            objectId,
            status: "not-sent",
          })),
        }),
        sent: false,
      });
      // DG-504: an optional key, claimed after the check above and before
      // anything is sent (email-keys.mjs).
      const value = await emailKeys.keyed({
        actor,
        operation: "sendShareEmail",
        key: idempotencyKey,
        request: { folderId, input },
        send: ({ keep }) => sendFolderShare(target, keep),
      });
      return { value };
      async function sendFolderShare(target, keep) {
        if (!canSendMail(mailer) || !shareEmailOrigin) return notSent();
        let messages;
        try {
          messages = target.recipients.map((r) =>
            shareEmail({
              sharerName: target.sharerName,
              folderName: target.folderName,
              role: r.role,
              place: target.place,
              origin: shareEmailOrigin,
            }),
          );
        } catch {
          return notSent();
        }
        return deliverShareMessages({
          actor,
          recipients: target.recipients,
          messages,
          limitKey: folderId,
          audit,
          resourceId: folderId,
          keep,
        });
      }
    },
    /**
     * Directory search for the people (and, where configured, groups) a
     * folder manager can share `folderId` with: an internal page
     * `{items: PrincipalDisplay[], nextPosition, exhausted, policyVersion}`.
     * Only a current manager of the folder may search (anyone else gets
     * `not-found` before any directory work); with `documentId` (DG-276), a
     * search for that shared document's new owner, also the document's own
     * owner. The check is
     * repeated after the directory answered; a policy change in between is
     * `stale-base`. The query is trimmed (`principalQuery`); pages hold at
     * most `PRINCIPAL_SEARCH.maxLimit` principals and carry no counts. Each
     * search that reaches the directory takes one token of the
     * per-credential and process-wide limit (`capacity-exceeded`). The
     * directory returns only eligible employees (and groups only where
     * group search is configured); no result is persisted or audited.
     */
    async searchPrincipals({
      actor,
      folderId,
      documentId,
      query: rawQuery,
      type,
      position = null,
      limit = PRINCIPAL_SEARCH.defaultLimit,
    }) {
      requireUuid(folderId);
      if (documentId !== undefined) requireUuid(documentId);
      // DG-276: with `documentId`, the search finds a new owner for that
      // shared document in this folder, so its own owner may search too.
      // DG-301: or people to share that one document with, so whoever may
      // change its own sharing (a Co-owner through its grants) may search.
      const authority = (tx) =>
        documentId === undefined
          ? manager(tx, actor, folderId)
          : checkSharedOwner(tx, actor, documentId)
              .catch(async (error) => {
                if (!(error instanceof StoreError)) throw error;
                try {
                  return await assetSharer(tx, actor, documentId);
                } catch {
                  throw error;
                }
              })
              .then((checked) => {
                if (checked.facts.documents[documentId].folderId !== folderId)
                  throw new StoreError("not-found");
                return checked;
              });
      const query = principalQuery(rawQuery);
      if (
        !Number.isInteger(limit) ||
        limit < 1 ||
        limit > PRINCIPAL_SEARCH.maxLimit ||
        (type !== undefined && !["user", "group"].includes(type))
      )
        throw new StoreError("invalid-input");
      const before = await store.read(authority),
        binding = {
          tenantId: settings.tenantId,
          actorId: actor.id,
          sessionId: actor.sessionId,
          sessionVersion: actor.sessionVersion,
          identityVersion: actor.identityVersion,
          epoch: before.facts.policyVersion,
          folderId,
          ...(documentId === undefined ? {} : { documentId }),
          query,
          type: type ?? null,
          limit,
        };
      let expiresAt = Math.min(
        actor.expiresAt,
        Date.parse(before.state.session.absoluteExpiresAt),
        Date.parse(before.state.session.idleExpiresAt),
      );
      if (position) {
        closedInput(position, ["binding", "provider"]);
        closedInput(position.binding, [...Object.keys(binding), "expiresAt"]);
        const { expiresAt: originalExpiry, ...stable } = position.binding;
        if (
          !Number.isFinite(originalExpiry) ||
          clock() >= originalExpiry ||
          Object.keys(stable).length !== Object.keys(binding).length ||
          Object.entries(binding).some(([key, value]) => stable[key] !== value)
        )
          throw new StoreError("stale-base");
        expiresAt = originalExpiry;
      }
      binding.expiresAt = expiresAt;
      if (!searchLimit.take(actor.sessionId))
        throw new StoreError("capacity-exceeded", { reason: "busy" });
      let result;
      try {
        result = await directory.search({
          query,
          type,
          position: position?.provider ?? null,
          limit,
          // DG-130: an invited member outside the eligibility groups is an
          // eligible colleague too (never a guest or a disabled account).
          invitedAmong: (objectIds) =>
            invitedAmongIn(store, settings.tenantId, objectIds),
        });
      } catch (error) {
        if (directorySignInRequired(error)) throw error;
        throw new StoreError("unavailable", { cause: error });
      }
      if (
        !result ||
        !Array.isArray(result.items) ||
        result.items.length > limit ||
        typeof result.exhausted !== "boolean" ||
        (!result.exhausted && !result.nextPosition) ||
        result.items.some(
          (item) =>
            item.tenantId !== settings.tenantId || (type && item.type !== type),
        )
      )
        throw new StoreError("unavailable");
      return store.read(async (tx) => {
        const { facts } = await authority(tx);
        if (
          facts.policyVersion !== before.facts.policyVersion ||
          clock() >= expiresAt
        )
          throw new StoreError("stale-base");
        return {
          // Directory identities; only the caller's own entry names its
          // subject, so a client can make itself an owner where the parent's
          // grants do not list it (an administrator inside Public, DG-127).
          items: result.items.map((item) =>
            projectPrincipalDisplay({
              ...item,
              subjectId:
                item.type === "user" && item.objectId === actor.objectId
                  ? actor.id
                  : null,
            }),
          ),
          exhausted: result.exhausted,
          nextPosition: result.exhausted
            ? null
            : { binding, provider: result.nextPosition },
          // The epoch both manager checks evaluated (cursor binding).
          policyVersion: String(facts.policyVersion),
        };
      });
    },
    /**
     * DG-301 GET /documents/{documentId}/access: the document's own grants
     * (`{value: GrantPage, etag}`, Co-owner as `folder-owner`, the `asset-access` ETag that
     * setAssetGrants needs) for whoever may change its sharing: an owner of
     * its folder or a Co-owner through its own grants. Everyone else gets
     * `not-found`; a private copy or a document in Public or the Catalog is
     * `asset-grants-refused`.
     */
    async getAssetGrants({ actor, documentId }) {
      requireUuid(documentId);
      const before = await store.read((tx) =>
          assetSharer(tx, actor, documentId),
        ),
        groups = before.facts.assetGrants[documentId].filter(
          (g) => g.principal.type === "group",
        );
      const evidence = await inspectSelections([], groups);
      // DG-506: the groups only its folder or a folder above names, for
      // display only (never refuses the request, `inspectInheritedGroups`).
      const above = await inspectInheritedGroups(
        inheritedOf(
          before.facts,
          before.facts.documents[documentId].folderId,
          true,
        ).inherited,
        groups,
      );
      return store.read(async (tx) => {
        const { facts, state } = await assetSharer(tx, actor, documentId);
        if (facts.policyVersion !== before.facts.policyVersion)
          throw new StoreError("stale-base");
        const items = await assetGrantDtos(
          tx,
          state,
          facts.assetGrants[documentId],
          evidence,
        );
        const value = validateManagedModel("GrantPage", {
          items,
          nextCursor: null,
          ...(await assetInherited(
            tx,
            state,
            actor,
            facts,
            documentId,
            facts.assetGrants[documentId],
            evidence,
            above,
          )),
        });
        return {
          value,
          etag: assetAccessEtag(
            documentId,
            await assetAccessVersion(tx, documentId),
          ),
        };
      });
    },
    /**
     * DG-301 PUT /documents/{documentId}/access: replaces the document's own
     * grants with `input` (SetAssetGrants: people, groups and Everyone
     * signed in, as Reader, Contributor or Co-owner sent as `folder-owner`;
     * Everyone signed in Reader only) under the `asset-access` If-Match. Who may: as
     * getAssetGrants. Grants only ever add to what the document's folder
     * gives; the document's owner is never among them and cannot be removed
     * here. Directory evidence is checked as for a folder's grants. One
     * policy transaction: the grants, the sharing version, a `document.share`
     * audit row (counts only) and a `document.changed` event.
     */
    async setAssetGrants({ actor, documentId, input, ifMatch, requestId }) {
      requireUuid(documentId);
      validateRequest("SetAssetGrants", input);
      preconditions.validateIfMatch(ifMatch);
      const audit = commandAudit(actor, ASSET_SHARE_AUDIT_ACTION, requestId);
      for (const g of input.grants)
        if (g.principal.tenantId !== settings.tenantId)
          throw new StoreError("invalid-input");
      const grants = input.grants.map((g) => ({
        principal: { ...g.principal },
        role: ASSET_ROLE_IN[g.role],
      }));
      const checked = await store.read(async (tx) => {
        const { facts } = await assetSharer(
          tx,
          actor,
          documentId,
          undefined,
          grants,
        );
        preconditions.requireIfMatch({
          ifMatch,
          tenantId: settings.tenantId,
          kind: "asset-access",
          id: documentId,
          lockedVersion: await assetAccessVersion(tx, documentId),
        });
        return facts;
      });
      const evidence = await inspectSelections([], grants, null, actor);
      // DG-506: the answer lists the inherited rows too; their groups that
      // the new grants do not name are inspected for display only, in a
      // map of their own (`evidence` alone decides the change), and never
      // refuse it (`inspectInheritedGroups`).
      const above = await inspectInheritedGroups(
        inheritedOf(checked, checked.documents[documentId].folderId, true)
          .inherited,
        grants,
      );
      return store.transaction(
        async (tx) => {
          const state = await c.authenticate(tx, actor);
          const { facts } = await assetSharer(
            tx,
            actor,
            documentId,
            state,
            grants,
          );
          await c.refresh(tx, actor, state);
          // The exclusive policy lock serializes every sharing change, so
          // the version read here is the one this change replaces.
          preconditions.requireIfMatch({
            ifMatch,
            tenantId: settings.tenantId,
            kind: "asset-access",
            id: documentId,
            lockedVersion: await assetAccessVersion(tx, documentId),
          });
          const current = facts.assetGrants[documentId];
          await assetMappings(tx, evidence, grants, state.now, current);
          const changed = await replaceAssetGrants(
            tx,
            documentId,
            current,
            grants,
          );
          const count = (role) =>
            changed.grants.filter((g) => g.role === role).length;
          await tx.audit.append({
            ...audit,
            resourceId: documentId,
            resourceVersion: changed.version,
            details: {
              readers: count("reader"),
              contributors: count("contributor"),
              coOwners: count("co-owner"),
            },
          });
          tx.outbox.enqueue({
            type: "document.changed",
            resourceId: documentId,
            requestId: audit.requestId,
          });
          const items = await assetGrantDtos(
            tx,
            state,
            changed.grants,
            evidence,
          );
          return {
            value: validateManagedModel("GrantPage", {
              items,
              nextCursor: null,
              ...(await assetInherited(
                tx,
                state,
                actor,
                facts,
                documentId,
                changed.grants,
                evidence,
                above,
              )),
            }),
            etag: assetAccessEtag(documentId, changed.version),
          };
        },
        { policyMutation: true },
      );
    },
    /**
     * DG-301 POST /documents/{documentId}/access/email: the sharing email
     * for one asset, as sendShareEmail is for a folder (same request and
     * result, same limits keyed by the document), to people holding a
     * direct user grant on the document itself. The message names the
     * asset, not its folder. Audited `document.share-email`.
     */
    async sendAssetShareEmail({
      actor,
      documentId,
      input,
      requestId,
      idempotencyKey,
    }) {
      requireUuid(documentId);
      validateRequest("ShareEmailRequest", input);
      const audit = commandAudit(
        actor,
        ASSET_SHARE_EMAIL_AUDIT_ACTION,
        requestId,
      );
      const wanted = input.recipients.map((r) => {
        if (r.tenantId !== settings.tenantId)
          throw new StoreError("invalid-input");
        return requireUuid(r.objectId);
      });
      if (new Set(wanted).size !== wanted.length)
        throw new StoreError("invalid-input");
      const target = await store.read(async (tx) => {
        const state = await c.authenticate(tx, actor, { effect: "mutation" });
        const { facts, d } = await assetSharer(tx, actor, documentId, state);
        const recipients = wanted.map((objectId) => {
          const grant = facts.assetGrants[documentId].find(
            (g) =>
              g.principal.type === "user" && g.principal.objectId === objectId,
          );
          if (!grant || objectId === actor.objectId)
            throw new StoreError("conflict");
          return { objectId, role: grant.role };
        });
        const sharer = await tx.readModels.subjects.get({
          tenantId: settings.tenantId,
          id: actor.id,
        });
        if (!sharer) throw new StoreError("not-found");
        return {
          recipients,
          sharerName: sharer.displayName,
          assetName: d.title,
          noun: ASSET_EMAIL_NOUNS[d.kind] ?? "item",
        };
      });
      const notSent = () => ({
        value: validateManagedModel("ShareEmailResult", {
          items: target.recipients.map(({ objectId }) => ({
            objectId,
            status: "not-sent",
          })),
        }),
        sent: false,
      });
      // DG-504: as sendShareEmail.
      const value = await emailKeys.keyed({
        actor,
        operation: "sendDocumentShareEmail",
        key: idempotencyKey,
        request: { documentId, input },
        send: ({ keep }) => sendAssetShare(target, keep),
      });
      return { value };
      async function sendAssetShare(target, keep) {
        if (!canSendMail(mailer) || !shareEmailOrigin) return notSent();
        let messages;
        try {
          messages = target.recipients.map((r) =>
            assetShareEmail({
              sharerName: target.sharerName,
              assetName: target.assetName,
              noun: target.noun,
              role: r.role,
              origin: shareEmailOrigin,
            }),
          );
        } catch {
          return notSent();
        }
        return deliverShareMessages({
          actor,
          recipients: target.recipients,
          messages,
          limitKey: documentId,
          audit,
          resourceId: documentId,
          keep,
        });
      }
    },
    /**
     * DG-301 POST /documents/{documentId}/access/unreadable-parts: the parts
     * of the document's current revision (pinned components and embedded
     * diagrams, catalog entries with a stored source, at any depth) that at
     * least one of `input.principals` cannot read, so the share dialog can
     * offer them too. Who may ask: as getAssetGrants. Only parts the caller
     * reads are named (others stay "not available" to the caller as well);
     * `canShare` says whether the caller may give that part grants of its
     * own. Group membership is unknown to Atlas, so a group counts as
     * reading a part only through a grant to that group or to everyone. A
     * folder Reader outside a Personal area reads a part only at a
     * published revision (`principalReadsDocument`): every revision the
     * document pins it at counts.
     */
    async unreadableParts({ actor, documentId, input }) {
      requireUuid(documentId);
      validateRequest("UnreadablePartsRequest", input);
      const principals = input.principals.map((p) => {
        if (p.tenantId !== settings.tenantId)
          throw new StoreError("invalid-input");
        return { type: p.type, objectId: requireUuid(p.objectId) };
      });
      return store.read(async (tx) => {
        const state = await c.authenticate(tx, actor),
          { d } = await assetSharer(tx, actor, documentId, state),
          resource = {
            kind: "document",
            id: documentId,
            revisionId: d.headRevisionId,
          },
          facts = await c.load(tx, actor, state, "history.read", resource, {
            render: true,
            partial: true,
          });
        const found = new Map(),
          seen = new Set(),
          pending = [d.headRevisionId];
        // Each part with the revisions it is drawn at.
        const note = (partId, revisionId) => {
          if (partId === documentId) return;
          if (!found.has(partId)) found.set(partId, new Set());
          found.get(partId).add(revisionId);
        };
        while (pending.length) {
          const rev = facts.revisions?.[pending.pop()];
          if (!rev || seen.has(rev.id)) continue;
          seen.add(rev.id);
          for (const pin of rev.dependencies ?? []) {
            note(pin.documentId, pin.revisionId);
            pending.push(pin.revisionId);
          }
          for (const entry of rev.catalogSnapshots ?? [])
            for (const source of entry.sources ?? []) {
              note(source.documentId, source.revisionId);
              pending.push(source.revisionId);
            }
        }
        const parts = [];
        for (const partId of [...found.keys()].sort()) {
          const part = facts.documents?.[partId];
          if (!part || part.deletedAt != null) continue;
          if (
            !effectiveDocumentAccess({
              actor,
              documentId: partId,
              facts,
              now: state.now,
            }).allowed
          )
            continue;
          const blind = principals.some((principal) =>
            [...found.get(partId)].some(
              (revisionId) =>
                !principalReadsDocument({
                  actor,
                  facts,
                  now: state.now,
                  documentId: partId,
                  principal,
                  revisionId,
                }).reads,
            ),
          );
          if (!blind) continue;
          parts.push({
            id: partId,
            kind: part.kind,
            title: part.title,
            folderId: part.folderId,
            canShare: authorizeAssetSharing({
              actor,
              documentId: partId,
              facts,
              now: state.now,
            }).allowed,
          });
          if (parts.length === 1000) break;
        }
        return validateManagedModel("UnreadableParts", { parts });
      });
    },
    deleteFolder,
    rename,
  };
}
