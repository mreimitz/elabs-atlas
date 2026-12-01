/**
 * Strict guards for the administrator endpoints (DG-73 owner decisions of 2026-10-04; the
 * administration operations of schema/managed-api.v1.json):
 *
 * - `GET /api/v1/admin/users` → `AdminUserPage`; `GET /api/v1/admin/users/{id}` → `AdminUser`
 * - suspension, sign-out and administrator commands → `AdminUser` / `SignOutResult`
 * - `POST /api/v1/admin/users/{id}/invitation/email` → `InvitationEmailResult` (owner
 *   decision 2026-10-11: the fixed invitation from the administrator's own mailbox)
 * - `GET /api/v1/admin/orphaned-folders` → `OrphanedFolderPage` (metadata only, no content)
 * - `POST /api/v1/recovery/{resourceId}/owner` → `Recovery` (components.schemas.Recovery)
 * - `GET /api/v1/admin/audit` → `AuditRecordPage` (DG-499: the audit record, oldest first)
 *
 * A non-administrator gets 404 from every one of them, like an unknown path. Exact keys,
 * enums and bounds: a deviating body is refused as a whole.
 */
import {
  array,
  boolean,
  dateTime,
  etagValue,
  fail,
  integer,
  nullable,
  oneOf,
  pageOf,
  shape,
  string,
  uuid,
  type Page,
} from "../guards";

export const ADMIN_USER_STATUSES = ["active", "suspended"] as const;
export type AdminUserStatus = (typeof ADMIN_USER_STATUSES)[number];
export const ELIGIBILITIES = ["eligible", "ineligible", "unknown"] as const;
export type Eligibility = (typeof ELIGIBILITIES)[number];
/** The `status` filter of `GET /api/v1/admin/users`. */
export const ADMIN_USER_FILTERS = ["all", "active", "suspended"] as const;
export type AdminUserFilter = (typeof ADMIN_USER_FILTERS)[number];

/** `AdminUser`: one person as administrators see them; never any content. */
export interface AdminUser {
  /** The Atlas subject ID. */
  id: string;
  displayName: string;
  status: AdminUserStatus;
  /** The last known directory answer from stored evidence, never a live lookup. */
  eligibility: Eligibility;
  /** DG-507: the stored sign-in address (Atlas's own sign-in), or null when Atlas does not know it. */
  email: string | null;
  lastSignInAt: string | null;
  /** Why the person is an administrator: the company group, an Atlas grant, both or neither. */
  administrator: { group: boolean; atlas: boolean };
  activeSessions: number;
  activeApiKeys: number;
  suspendedAt: string | null;
  /** DG-130: the active administrator invitation, or null. */
  invitation: AdminInvitation | null;
  version: string;
}

/** `AdminUser.invitation`: who invited the person and when. */
export interface AdminInvitation {
  invitedAt: string;
  invitedBy: { id: string; displayName: string };
}

export const DIRECTORY_ACCESS = ["invited", "group", "none"] as const;
export type DirectoryAccess = (typeof DIRECTORY_ACCESS)[number];

/** `AdminDirectoryEntry`: one enabled directory tenant member found by the directory search. */
export interface AdminDirectoryEntry {
  type: "user";
  tenantId: string;
  objectId: string;
  displayName: string;
  mail: string | null;
  subjectId: string | null;
  access: DirectoryAccess;
}

export interface SignOutResult {
  revokedSessions: number;
  revokedApiKeys: number;
}

/**
 * Microsoft accepted the invitation email (`recipient`, the directory's address), or the
 * deployment sends no email (DG-403, `ATLAS_MAIL=none`): `not-sent` with `link`, the public
 * origin the person signs in at, for the administrator to pass on with the copied invitation.
 */
export type InvitationEmailResult =
  { recipient: string } | { status: "not-sent"; link: string };

/** A team folder whose explicit owners are all ineligible or suspended. */
export interface OrphanedFolder {
  id: string;
  name: string;
  formerOwners: { displayName: string }[];
  /** The folder's current ETag: the recovery command's `If-Match`. */
  etag: string;
}

/** `components.schemas.Recovery`: what `recoverOwnership` answers. */
export interface Recovery {
  id: string;
  resourceId: string;
  actorId: string;
  newOwnerId: string;
  reason: string;
  ticketReference: string;
  createdAt: string;
}

const COUNT_MAX = Number.MAX_SAFE_INTEGER;
/** `OrphanedFolder.formerOwners` maxItems in the contract. */
export const FORMER_OWNERS_MAX = 1000;

function displayName(value: unknown, where: string): string {
  return string(value, where, { min: 1, max: 256 });
}

export function parseAdminUser(value: unknown, where = "AdminUser"): AdminUser {
  const v = shape(
    value,
    where,
    [
      "id",
      "displayName",
      "status",
      "eligibility",
      "lastSignInAt",
      "administrator",
      "activeSessions",
      "activeApiKeys",
      "suspendedAt",
      "invitation",
      "version",
    ],
    ["email"],
  );
  const administrator = shape(v.administrator, `${where}.administrator`, [
    "group",
    "atlas",
  ]);
  return {
    id: uuid(v.id, `${where}.id`, 36),
    displayName: displayName(v.displayName, `${where}.displayName`),
    status: oneOf(v.status, `${where}.status`, ADMIN_USER_STATUSES),
    eligibility: oneOf(v.eligibility, `${where}.eligibility`, ELIGIBILITIES),
    // An answer from before contract 1.51.0 has no address: unknown.
    email: nullable(v.email ?? null, `${where}.email`, (t, w) =>
      string(t, w, { min: 3, max: 254 }),
    ),
    lastSignInAt: nullable(v.lastSignInAt, `${where}.lastSignInAt`, (t, w) =>
      dateTime(t, w, 64),
    ),
    administrator: {
      group: boolean(administrator.group, `${where}.administrator.group`),
      atlas: boolean(administrator.atlas, `${where}.administrator.atlas`),
    },
    activeSessions: integer(
      v.activeSessions,
      `${where}.activeSessions`,
      0,
      COUNT_MAX,
    ),
    activeApiKeys: integer(
      v.activeApiKeys,
      `${where}.activeApiKeys`,
      0,
      COUNT_MAX,
    ),
    suspendedAt: nullable(v.suspendedAt, `${where}.suspendedAt`, (t, w) =>
      dateTime(t, w, 64),
    ),
    invitation: nullable(v.invitation, `${where}.invitation`, (t, w) => {
      const i = shape(t, w, ["invitedAt", "invitedBy"]);
      const by = shape(i.invitedBy, `${w}.invitedBy`, ["id", "displayName"]);
      return {
        invitedAt: dateTime(i.invitedAt, `${w}.invitedAt`, 64),
        invitedBy: {
          id: uuid(by.id, `${w}.invitedBy.id`, 36),
          displayName: displayName(
            by.displayName,
            `${w}.invitedBy.displayName`,
          ),
        },
      };
    }),
    version: string(v.version, `${where}.version`, { min: 1, max: 128 }),
  };
}

/** `GET /api/v1/admin/directory` entries: 0 to 25 per answer. */
export function parseAdminDirectoryEntry(
  value: unknown,
  where = "AdminDirectoryEntry",
): AdminDirectoryEntry {
  const v = shape(value, where, [
    "type",
    "tenantId",
    "objectId",
    "displayName",
    "mail",
    "subjectId",
    "access",
  ]);
  return {
    type: oneOf(v.type, `${where}.type`, ["user"] as const),
    tenantId: uuid(v.tenantId, `${where}.tenantId`, 36),
    objectId: uuid(v.objectId, `${where}.objectId`, 36),
    displayName: displayName(v.displayName, `${where}.displayName`),
    mail: nullable(v.mail, `${where}.mail`, (t, w) =>
      string(t, w, { min: 1, max: 320 }),
    ),
    subjectId: nullable(v.subjectId, `${where}.subjectId`, (t, w) =>
      uuid(t, w, 36),
    ),
    access: oneOf(v.access, `${where}.access`, DIRECTORY_ACCESS),
  };
}

export function parseAdminDirectory(
  value: unknown,
  where = "AdminDirectory",
): { items: AdminDirectoryEntry[] } {
  const v = shape(value, where, ["items"]);
  return {
    items: array(v.items, `${where}.items`, 25, parseAdminDirectoryEntry),
  };
}

/** `EmailInvitation` (contract 1.30.0): an open invitation by email address. */
export interface EmailInvitation {
  id: string;
  email: string;
  invitedBy: string;
  invitedByName: string | null;
  invitedAt: string;
}

export function parseEmailInvitation(
  value: unknown,
  where = "EmailInvitation",
): EmailInvitation {
  const v = shape(value, where, [
    "id",
    "email",
    "invitedBy",
    "invitedByName",
    "invitedAt",
  ]);
  return {
    id: uuid(v.id, `${where}.id`, 36),
    email: string(v.email, `${where}.email`, { min: 3, max: 254 }),
    invitedBy: uuid(v.invitedBy, `${where}.invitedBy`, 36),
    invitedByName: nullable(v.invitedByName, `${where}.invitedByName`, (t, w) =>
      string(t, w, { min: 0, max: 256 }),
    ),
    invitedAt: dateTime(v.invitedAt, `${where}.invitedAt`, 64),
  };
}

/** How a new invitation's link reached the person (contract 1.36.0, DG-398). */
export const EMAIL_INVITATION_DELIVERIES = [
  "sent",
  "copy-link",
  "not-sent",
] as const;
export type EmailInvitationDelivery =
  (typeof EMAIL_INVITATION_DELIVERIES)[number];

/**
 * `EmailInvitationCreated` (contract 1.36.0, DG-398): the invitation the create answer names,
 * plus how its sign-in link was delivered and, unless Atlas emailed it, the link to copy. Both
 * extra keys are optional here so an answer in the older `EmailInvitation` shape still reads.
 */
export interface EmailInvitationCreated extends EmailInvitation {
  delivery?: EmailInvitationDelivery;
  link?: string;
}

export function parseEmailInvitationCreated(
  value: unknown,
  where = "EmailInvitationCreated",
): EmailInvitationCreated {
  const v = shape(
    value,
    where,
    ["id", "email", "invitedBy", "invitedByName", "invitedAt"],
    ["delivery", "link"],
  );
  const { delivery, link, ...base } = v;
  const created: EmailInvitationCreated = parseEmailInvitation(base, where);
  if ("delivery" in v)
    created.delivery = oneOf(
      delivery,
      `${where}.delivery`,
      EMAIL_INVITATION_DELIVERIES,
    );
  if ("link" in v)
    created.link = string(link, `${where}.link`, {
      min: 8,
      max: 2048,
      pattern: /^https?:\/\/[^\s]+$/,
    });
  return created;
}

/** `EmailInvitationPage`: the open invitations, oldest first, at most 500. */
export function parseEmailInvitationPage(
  value: unknown,
  where = "EmailInvitationPage",
): { items: EmailInvitation[] } {
  const v = shape(value, where, ["items"]);
  return {
    items: array(v.items, `${where}.items`, 500, parseEmailInvitation),
  };
}

export const parseAdminUserPage: (value: unknown) => Page<AdminUser> = pageOf(
  "AdminUserPage",
  parseAdminUser,
  100,
  1,
);

/**
 * DG-499: one row of the audit record as `GET /api/v1/admin/audit` answers it. `details` is the
 * row's free JSON, user data: the Audit tab shows it as text, never as markup.
 */
export interface AuditRecord {
  id: string;
  createdAt: string;
  action: string;
  actor: { id: string; displayName: string | null };
  resourceId: string;
  resourceVersion: number | null;
  requestId: string;
  apiKeyId: string | null;
  details: Record<string, unknown>;
}

/** `AuditRecordPage`: up to 100 rows, the next page's cursor, and the effective upper bound. */
export interface AuditRecordPage {
  items: AuditRecord[];
  nextCursor: string | null;
  /** The `to` the server used: at most five minutes before now. */
  to: string;
}

/** `AuditRecordPage.items` maxItems: the route's largest `limit`. */
export const AUDIT_PAGE_MAX = 100;

export function parseAuditRecord(
  value: unknown,
  where = "AuditRecord",
): AuditRecord {
  const v = shape(value, where, [
    "id",
    "createdAt",
    "action",
    "actor",
    "resourceId",
    "resourceVersion",
    "requestId",
    "apiKeyId",
    "details",
  ]);
  const actor = shape(v.actor, `${where}.actor`, ["id", "displayName"]);
  const details = v.details;
  if (details === null || typeof details !== "object" || Array.isArray(details))
    fail(`${where}.details`);
  return {
    id: uuid(v.id, `${where}.id`, 36),
    createdAt: dateTime(v.createdAt, `${where}.createdAt`, 64),
    action: string(v.action, `${where}.action`, { min: 1 }),
    actor: {
      id: uuid(actor.id, `${where}.actor.id`, 36),
      displayName: nullable(
        actor.displayName,
        `${where}.actor.displayName`,
        (t, w) => string(t, w, { max: 256 }),
      ),
    },
    resourceId: uuid(v.resourceId, `${where}.resourceId`, 36),
    resourceVersion: nullable(
      v.resourceVersion,
      `${where}.resourceVersion`,
      (t, w) => integer(t, w, 0, COUNT_MAX),
    ),
    requestId: string(v.requestId, `${where}.requestId`, { min: 1 }),
    apiKeyId: nullable(v.apiKeyId, `${where}.apiKeyId`, (t, w) =>
      uuid(t, w, 36),
    ),
    details: details as Record<string, unknown>,
  };
}

export function parseAuditRecordPage(
  value: unknown,
  where = "AuditRecordPage",
): AuditRecordPage {
  const v = shape(value, where, ["items", "nextCursor", "to"]);
  return {
    items: array(v.items, `${where}.items`, AUDIT_PAGE_MAX, parseAuditRecord),
    nextCursor: nullable(v.nextCursor, `${where}.nextCursor`, (c, w) =>
      string(c, w, { min: 1 }),
    ),
    to: dateTime(v.to, `${where}.to`, 64),
  };
}

/** DG-109 step 2b: the tenant's starter content (`StarterContent`). */
/** DG-382: whether this deployment's render service is set up and answers (administrators only). */
export const RENDER_SERVICE_STATES = [
  "not-configured",
  "config-invalid",
  "keys-required",
  "configured",
] as const;
export const RENDER_SERVICE_REASONS = [
  "not-configured",
  "config-invalid",
  "keys-required",
  "unreachable",
  "browser-unavailable",
  "token-rejected",
  "wrong-endpoint",
] as const;
export interface RenderServiceStatus {
  configured: boolean;
  state: (typeof RENDER_SERVICE_STATES)[number];
  /** `null` unless configured. */
  reachable: boolean | null;
  reason?: (typeof RENDER_SERVICE_REASONS)[number];
}
export function parseRenderServiceStatus(
  value: unknown,
  where = "RenderServiceStatus",
): RenderServiceStatus {
  const v = shape(
    value,
    where,
    ["configured", "state", "reachable"],
    ["reason"],
  );
  const result: RenderServiceStatus = {
    configured: boolean(v.configured, `${where}.configured`),
    state: oneOf(v.state, `${where}.state`, RENDER_SERVICE_STATES),
    reachable:
      v.reachable === null ? null : boolean(v.reachable, `${where}.reachable`),
  };
  if (v.reason !== undefined)
    result.reason = oneOf(v.reason, `${where}.reason`, RENDER_SERVICE_REASONS);
  return result;
}

export const STARTER_CONTENT_STATES = [
  "absent",
  "running",
  "incomplete",
  "complete",
] as const;
export interface StarterContent {
  state: (typeof STARTER_CONTENT_STATES)[number];
  /** Whether this administrator may add or finish it now. */
  canAdd: boolean;
  /** While running or incomplete: starters published so far, of the release's total. */
  progress?: { published: number; total: number };
}
export function parseStarterContent(
  value: unknown,
  where = "StarterContent",
): StarterContent {
  const v = shape(value, where, ["state", "canAdd"], ["progress"]);
  const result: StarterContent = {
    state: oneOf(v.state, `${where}.state`, STARTER_CONTENT_STATES),
    canAdd: boolean(v.canAdd, `${where}.canAdd`),
  };
  if (v.progress !== undefined) {
    const p = shape(v.progress, `${where}.progress`, ["published", "total"]);
    result.progress = {
      published: integer(
        p.published,
        `${where}.progress.published`,
        0,
        COUNT_MAX,
      ),
      total: integer(p.total, `${where}.progress.total`, 0, COUNT_MAX),
    };
  }
  return result;
}

export function parseSignOutResult(
  value: unknown,
  where = "SignOutResult",
): SignOutResult {
  const v = shape(value, where, ["revokedSessions", "revokedApiKeys"]);
  return {
    revokedSessions: integer(
      v.revokedSessions,
      `${where}.revokedSessions`,
      0,
      COUNT_MAX,
    ),
    revokedApiKeys: integer(
      v.revokedApiKeys,
      `${where}.revokedApiKeys`,
      0,
      COUNT_MAX,
    ),
  };
}

export function parseInvitationEmailResult(
  value: unknown,
  where = "InvitationEmailResult",
): InvitationEmailResult {
  if (value !== null && typeof value === "object" && "status" in value) {
    const v = shape(value, where, ["status", "link"]);
    return {
      status: oneOf(v.status, `${where}.status`, ["not-sent"] as const),
      link: string(v.link, `${where}.link`, {
        min: 8,
        max: 2048,
        pattern: /^https?:\/\/[^\s]+$/,
      }),
    };
  }
  const v = shape(value, where, ["recipient"]);
  return {
    recipient: string(v.recipient, `${where}.recipient`, { min: 3, max: 320 }),
  };
}

export function parseOrphanedFolder(
  value: unknown,
  where = "OrphanedFolder",
): OrphanedFolder {
  const v = shape(value, where, ["id", "name", "formerOwners", "etag"]);
  return {
    id: uuid(v.id, `${where}.id`, 36),
    name: string(v.name, `${where}.name`, { min: 1 }),
    formerOwners: array(
      v.formerOwners,
      `${where}.formerOwners`,
      FORMER_OWNERS_MAX,
      (o, w) => {
        const owner = shape(o, w, ["displayName"]);
        return {
          displayName: displayName(owner.displayName, `${w}.displayName`),
        };
      },
    ),
    etag: etagValue(v.etag, `${where}.etag`),
  };
}

export const parseOrphanedFolderPage: (value: unknown) => Page<OrphanedFolder> =
  pageOf("OrphanedFolderPage", parseOrphanedFolder, 100, 1);

export function parseRecovery(value: unknown, where = "Recovery"): Recovery {
  const v = shape(value, where, [
    "id",
    "resourceId",
    "actorId",
    "newOwnerId",
    "reason",
    "ticketReference",
    "createdAt",
  ]);
  return {
    id: uuid(v.id, `${where}.id`),
    resourceId: uuid(v.resourceId, `${where}.resourceId`),
    actorId: uuid(v.actorId, `${where}.actorId`),
    newOwnerId: uuid(v.newOwnerId, `${where}.newOwnerId`),
    reason: string(v.reason, `${where}.reason`, { min: 1 }),
    ticketReference: string(v.ticketReference, `${where}.ticketReference`, {
      min: 1,
    }),
    createdAt: dateTime(v.createdAt, `${where}.createdAt`),
  };
}

/** An administrator for any reason: the company group or an Atlas grant. */
export function isAdministrator(user: Pick<AdminUser, "administrator">) {
  return user.administrator.group || user.administrator.atlas;
}
