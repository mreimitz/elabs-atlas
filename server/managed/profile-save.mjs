import { randomUUID } from "node:crypto";
import { StoreError } from "./store-errors.mjs";
import { authorizeAdministrator, authorizeFolderManager } from "./policy.mjs";
import { referenceDiagnostic } from "./document-pins.mjs";
import { inspectProfileDescriptor } from "./profile-descriptor.mjs";
import {
  isProfileKind,
  PROFILE_MESSAGES,
  profileMessages,
} from "./profile-checks.mjs";
import { safeYaml, yamlWriteProblem } from "./safe-yaml.mjs";
import { commandAudit } from "./service-context.mjs";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** The audit action of the folder rename a project's `name` makes. */
export const PROJECT_FOLDER_RENAME_ACTION = "folder.rename";

/**
 * The value at top-level `key` of a profile file's text, canonical (JSON), or
 * undefined when the key is absent or the text is not a readable mapping.
 * DG-443: a text past a YAML write bound (safe-yaml.mjs `yamlWriteProblem`; a
 * head stored before DG-64) is not readable and is never parsed.
 */
function rawKey(text, key) {
  if (yamlWriteProblem(text) !== null) return undefined;
  let read;
  try {
    read = safeYaml(text);
  } catch {
    return undefined;
  }
  const value = read.ok ? read.value : null;
  if (!value || typeof value !== "object" || Array.isArray(value))
    return undefined;
  return Object.hasOwn(value, key) ? JSON.stringify(value[key]) : undefined;
}

/**
 * What a save of a profile file's `text` over its head `headText` does
 * beyond the ordinary save (DG-260, RS-23 contract §2), checked inside the
 * save's read transaction:
 *
 * - `contributors` is written by the apply flow and *Add person* only
 *   (DG-262): a text save, a restore included, that changes it is
 *   `profile-key-readonly` (400 naming the key). `flow` is set only by the
 *   project services' own writes (project-services.mjs), which may.
 * - A changed or removed `owner.subject` needs the saver to be the current
 *   owner or an administrator (owner decision 2026-10-26, DG-262; an
 *   administrator only where the facts carry that evidence, the Public
 *   area), else `project-owner-forbidden` (403). Only a file whose head
 *   names no owner may be given one by a co-owner of the folder too. The new
 *   owner must name an active person of the tenant, else a `ref-invalid`
 *   diagnostic (an invalid revision, refused in a shared folder), and,
 *   unless an administrator saves or the saver names themselves, a current
 *   co-owner of the folder (one of its explicit owners), else
 *   `project-owner-target` (409).
 *
 * Returns null for any other kind, else `{ name, ownerSubjectId,
 * diagnostics }`: the title the document takes (the profile's well-formed
 * `name`, or null), the new owner to make a co-owner (or null) and the
 * diagnostics to add to the save.
 */
export async function planProfileSave(
  tx,
  { actor, state, tenantId, document, facts, headText, text, flow = false },
) {
  if (!isProfileKind(document.kind)) return null;
  const next = inspectProfileDescriptor(document.kind, text),
    prior = inspectProfileDescriptor(document.kind, headText);
  if (
    flow !== true &&
    rawKey(text, "contributors") !== rawKey(headText, "contributors")
  )
    throw new StoreError("profile-key-readonly");
  const diagnostics = [];
  const owner = next.profile?.owner?.subject,
    priorOwner = prior.profile?.owner?.subject;
  let ownerSubjectId = null;
  if (owner !== priorOwner) {
    const now = state.now;
    const administrator =
      authorizeAdministrator({ actor, facts, now }).allowed === true;
    const allowed =
      administrator ||
      (priorOwner !== undefined
        ? priorOwner === actor.id
        : authorizeFolderManager({
            actor,
            folderId: document.folderId,
            facts,
            now,
          }).allowed === true);
    if (!allowed) throw new StoreError("project-owner-forbidden");
    if (owner !== undefined) {
      const active =
        UUID.test(owner) &&
        (await tx.comments.subjects(tenantId, [owner])).length === 1;
      if (!active)
        diagnostics.push(
          referenceDiagnostic("ref-invalid", "error", PROFILE_MESSAGES.owner()),
        );
      else if (
        !administrator &&
        owner !== actor.id &&
        !(await tx.folders.get(document.folderId)).ownerIds.includes(owner)
      )
        throw new StoreError("project-owner-target");
      else ownerSubjectId = owner;
    }
  }
  // DG-256 (RS-22 §3 "People"): every subject a product's `people` names is
  // a known, active person of the tenant (the comments' mention rule); the
  // message gives the path only.
  if (document.kind === "product" && next.profile?.people) {
    const named = [];
    for (const [category, list] of Object.entries(next.profile.people))
      (Array.isArray(list) ? list : []).forEach((person, i) => {
        if (typeof person?.subject === "string")
          named.push({
            subject: person.subject,
            path: `people.${category}[${i}].subject`,
          });
      });
    const wellFormed = [
      ...new Set(named.map((n) => n.subject).filter((s) => UUID.test(s))),
    ];
    const active = new Set(
      wellFormed.length
        ? (await tx.comments.subjects(tenantId, wellFormed)).map((s) => s.id)
        : [],
    );
    const messages = profileMessages("product");
    for (const { subject, path } of named)
      if (!active.has(subject))
        diagnostics.push(
          referenceDiagnostic("ref-invalid", "error", messages.person(path)),
        );
  }
  return {
    name: typeof next.profile?.name === "string" ? next.profile.name : null,
    ownerSubjectId,
    diagnostics,
  };
}

/**
 * The side effects of a profile save, in the save's transaction after its
 * revision is appended: the document's title follows `name` (a
 * `document.rename` audit row), its folder is renamed to the same name (a
 * `folder.rename` audit row with `details.from: "project"`), and a new
 * owner who holds no `folder-owner` grant on the folder gains one (a
 * `folder.manage` audit row and a policy change). Returns the document row
 * after the rename (its version is the ETag's).
 */
export async function applyProfileSave(
  tx,
  { actor, tenantId, document, plan, requestId },
) {
  let value = document;
  if (plan.name !== null && plan.name !== document.title) {
    value = await tx.documents.rename({
      documentId: document.id,
      expectedVersion: document.version,
      title: plan.name,
      audit: {
        ...commandAudit(actor, "document.rename", requestId),
        details: { title: plan.name, was: document.title, from: document.kind },
      },
    });
    value = { ...document, ...value };
  }
  const folder = await tx.folders.get(document.folderId, { lock: true });
  if (plan.name !== null && plan.name !== folder.name)
    await tx.folders.rename({
      id: folder.id,
      expectedVersion: folder.version,
      name: plan.name,
      audit: {
        ...commandAudit(actor, PROJECT_FOLDER_RENAME_ACTION, requestId),
        details: { name: plan.name, was: folder.name, from: document.kind },
      },
    });
  if (plan.ownerSubjectId)
    await grantOwner(tx, {
      actor,
      tenantId,
      folderId: folder.id,
      subjectId: plan.ownerSubjectId,
      requestId,
    });
  return value;
}

/**
 * Makes `subjectId` a co-owner of a folder: a user `folder-owner` grant (an
 * existing grant of theirs is raised to it) and a place among the folder's
 * owners (the store keeps the two in step: every user `folder-owner` grant is
 * an owner's); nothing when they hold both.
 */
export async function grantOwner(
  tx,
  { actor, tenantId, folderId, subjectId, requestId },
) {
  const subject = await tx.subjects.get(subjectId);
  const grants = await tx.projects.grantsOf(folderId);
  const mine = grants.find(
    (g) =>
      g.principal.type === "user" &&
      g.principal.tenantId === tenantId &&
      g.principal.objectId === subject.objectId,
  );
  const folder = await tx.folders.get(folderId, { lock: true });
  if (mine?.role === "folder-owner" && folder.ownerIds.includes(subjectId))
    return;
  if (mine) mine.role = "folder-owner";
  else
    grants.push({
      id: randomUUID(),
      role: "folder-owner",
      principal: { tenantId, type: "user", objectId: subject.objectId },
    });
  await tx.folders.replacePolicy({
    id: folderId,
    expectedVersion: folder.version,
    accessMode: folder.accessMode,
    ownerIds: [...new Set([...folder.ownerIds, subjectId])],
    grants,
    tenantId,
    audit: {
      ...commandAudit(actor, "folder.manage", requestId),
      details: { from: "project", ownerGrant: subjectId },
    },
  });
}

/**
 * DG-262: takes `subjectId`'s place as a co-owner of a folder away (a
 * contributor removed through *Add person*): their user `folder-owner`
 * grant and their place among the folder's owners. Nothing when they hold
 * neither, and never the folder's last owner (the project's owner is one).
 */
export async function revokeOwner(
  tx,
  { actor, tenantId, folderId, subjectId, requestId },
) {
  const subject = await tx.subjects.get(subjectId);
  const grants = await tx.projects.grantsOf(folderId);
  const kept = grants.filter(
    (g) =>
      !(
        g.role === "folder-owner" &&
        g.principal.type === "user" &&
        g.principal.tenantId === tenantId &&
        g.principal.objectId === subject.objectId
      ),
  );
  const folder = await tx.folders.get(folderId, { lock: true });
  const ownerIds = folder.ownerIds.filter((id) => id !== subjectId);
  if (
    (kept.length === grants.length &&
      ownerIds.length === folder.ownerIds.length) ||
    !ownerIds.length
  )
    return;
  await tx.folders.replacePolicy({
    id: folderId,
    expectedVersion: folder.version,
    accessMode: folder.accessMode,
    ownerIds,
    grants: kept,
    tenantId,
    audit: {
      ...commandAudit(actor, "folder.manage", requestId),
      details: { from: "project", ownerRevoked: subjectId },
    },
  });
}
