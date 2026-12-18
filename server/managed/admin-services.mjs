import { createHash, randomBytes } from "node:crypto";
import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import contract from "./managed-contract.mjs";
import { StoreError } from "./store-errors.mjs";
import {
  canSendMail,
  mailOf,
  mailOff,
  senderFor,
  sendThroughMail,
} from "./mail.mjs";
import { directorySignInRequired } from "./identity-errors.mjs";
import { createCredentialRevocations } from "./identity.mjs";
import {
  closedInput,
  createAdministratorAuthority,
  loadAdministrationFacts,
  requireUuid,
} from "./facts.mjs";
import { evaluateAdministration } from "./policy.mjs";
import { normaliseInvitationEmail } from "./repositories/administration.mjs";
import { commandAudit, createServiceContext } from "./service-context.mjs";
import { createEmailKeys, unsent } from "./email-keys.mjs";
import { validateIfMatch } from "./preconditions.mjs";
import {
  PRINCIPAL_SEARCH,
  createPrincipalSearchLimit,
  principalQuery,
} from "./principal-search.mjs";
import {
  createInvitationEmailLimit,
  invitationEmail,
} from "./invitation-email.mjs";
import { accountInviteEmail } from "./atlas-email.mjs";

/**
 * Administration services (owner decisions 2026-10-04; DG-72, DG-73).
 *
 * Administrators are members of the configured company administrator group
 * (`administratorEvidence`, the G-RESTRICTED-ADMIN seam; may be absent) plus
 * people holding an active Atlas administrator grant. Every method rechecks
 * the actor's session and administrator authority in its own transaction;
 * a non-administrator gets `not-found` for every method and every target,
 * exactly like an unknown person. Administrators see people and their
 * administration state, never folder or document content.
 *
 * Mutations run in an exclusive policy transaction (the policy epoch
 * advances, so open cursors restart), write exactly one audit row with a
 * distinct action in that transaction, and refuse during read-only
 * directory-outage grace (`session-read-only`). Refusals write nothing.
 * Suspension and forced sign-out revoke the person's sessions and every
 * credential registered with `credentialRevocations` (see identity.mjs).
 *
 * Invitations (DG-130, owner decision 2026-10-11): an administrator finds an
 * enabled member of the tenant in the directory and invites them; an active
 * invitation makes that person eligible outside the eligibility groups.
 * Cancelling it ends their sessions and keys in the same transaction unless
 * a live directory check confirms group eligibility. The administrator may
 * email the invited person a fixed invitation from their own mailbox
 * (delegated Mail.Send, owner decision 2026-10-11; `sendInvitationEmail`).
 *
 * The HTTP shapes are the administration operations of
 * schema/managed-api.v1.json; ADMINISTRATION_SCHEMAS below equals its
 * `components.schemas` entries (managed-contract.test.mjs) and validates
 * every response.
 */
// Directory `sendMail` outcomes other than `sent` (directory.mjs).
const MAIL_OUTCOMES = new Set([
  "unknown",
  "ineligible",
  "no-address",
  "refused",
  "unavailable",
  "uncertain",
]);
export const ADMIN_AUDIT_ACTIONS = Object.freeze({
  suspend: "admin.user.suspend",
  unsuspend: "admin.user.unsuspend",
  signOut: "admin.user.sign-out",
  grant: "admin.role.grant",
  revoke: "admin.role.revoke",
  invite: "admin.user.invite",
  uninvite: "admin.user.uninvite",
  // Owner decision 2026-10-11. The audit table's action is free text, so
  // this needs no migration; the row records actor and person, never the
  // message or the address.
  invitationEmail: "admin.user.invitation-email",
  // DG-397 B3: invitations by email address on a personal sign-in
  // deployment. The row records the invitation's ID, never the address.
  emailInvite: "admin.email-invitation.create",
  emailUninvite: "admin.email-invitation.cancel",
  // The invited person's first Google sign-in used the invitation; the
  // actor is the inviting administrator (the person has no session yet).
  emailAccepted: "admin.email-invitation.accept",
  // DG-499: one row per page of the audit record an administrator reads,
  // with the filters and the number of rows returned, never the rows.
  auditRead: "admin.audit.read",
});
/**
 * DG-499: rows written less than this long ago are not exportable yet. An
 * audit row's created_at is set when it is inserted, but the row becomes
 * visible only when its transaction commits; a page that already passed a
 * time would skip a row committed later with an earlier time. Atlas's own
 * transactions end well within five minutes (statements and idle time are
 * capped at one minute each), so the clamp keeps every page complete.
 */
export const AUDIT_EXPORT_SETTLE_MS = 5 * 60 * 1000;
/** DG-499: the longest action prefix the audit export accepts. */
export const AUDIT_ACTION_PREFIX_MAX = 128;
/** Audit actions of the operator bootstrap CLI (scripts/admin-managed.mjs). */
export const OPERATOR_AUDIT_ACTIONS = Object.freeze({
  grant: "operator.role.grant",
  revoke: "operator.role.revoke",
});
export const ADMIN_USER_STATUSES = Object.freeze([
  "active",
  "suspended",
  // DG-198: a pending invitation (active invitation, not suspended, never
  // signed in), the Users table's "Invited".
  "invited",
  "all",
]);
/**
 * DG-198: at most this many people per bulk suspension or bulk sign-out, one
 * page of the Users table (`listAdminUsers` default limit).
 */
export const ADMIN_BULK_LIMIT = 50;

const uuidSchema = { type: "string", format: "uuid", maxLength: 36 };
const timeOrNull = {
  anyOf: [
    { type: "string", format: "date-time", maxLength: 64 },
    { type: "null" },
  ],
};
const count = { type: "integer", minimum: 0, maximum: 9007199254740991 };
const singleLine = (max, description) => ({
  type: "string",
  minLength: 1,
  maxLength: max,
  pattern:
    "^[^\\u0000-\\u001f\\u007f-\\u009f]*[^\\s\\u0000-\\u001f\\u007f-\\u009f][^\\u0000-\\u001f\\u007f-\\u009f]*$",
  description,
});
const page = (item) => ({
  type: "object",
  properties: {
    items: {
      type: "array",
      items: { $ref: `#/components/schemas/${item}` },
      maxItems: 100,
    },
    nextCursor: { type: ["string", "null"], maxLength: 4096 },
  },
  required: ["items", "nextCursor"],
  additionalProperties: false,
});
function deepFreeze(value) {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) deepFreeze(child);
  }
  return value;
}
/** The administration `components.schemas` of schema/managed-api.v1.json. */
export const ADMINISTRATION_SCHEMAS = deepFreeze({
  AdminUser: {
    type: "object",
    description:
      "A person known to Atlas and their administration state, for administrators only. Contains no folder or document information.",
    properties: {
      id: { ...uuidSchema, description: "Atlas subject ID." },
      displayName: { type: "string", minLength: 1, maxLength: 256 },
      status: { type: "string", enum: ["active", "suspended"] },
      eligibility: {
        type: "string",
        enum: ["eligible", "ineligible", "unknown"],
        description:
          "Last known from stored evidence: the latest successful directory check persisted with the person's sessions against a recorded loss of eligibility. Never a live directory call per row.",
      },
      email: {
        description:
          "The person's sign-in address where Atlas stores it (an account of Atlas's own sign-in), or null: unknown under Microsoft Entra and the development sign-in (DG-507).",
        anyOf: [
          { type: "string", minLength: 3, maxLength: 254 },
          { type: "null" },
        ],
      },
      lastSignInAt: timeOrNull,
      administrator: {
        type: "object",
        properties: {
          group: {
            type: "boolean",
            description:
              "Last known member of the configured company administrator group (from stored session evidence; false when no group is configured). Cannot be changed in Atlas.",
          },
          atlas: {
            type: "boolean",
            description: "Holds an active Atlas administrator grant.",
          },
        },
        required: ["group", "atlas"],
        additionalProperties: false,
      },
      activeSessions: count,
      activeApiKeys: count,
      suspendedAt: timeOrNull,
      invitation: {
        description:
          "The person's active Atlas invitation (DG-130), or null. An invited enabled member of the tenant is eligible without being in an eligibility group.",
        anyOf: [
          {
            type: "object",
            properties: {
              invitedAt: { type: "string", format: "date-time", maxLength: 64 },
              invitedBy: { $ref: "#/components/schemas/SubjectDisplay" },
            },
            required: ["invitedAt", "invitedBy"],
            additionalProperties: false,
          },
          { type: "null" },
        ],
      },
      version: {
        type: "string",
        pattern: "^[1-9][0-9]{0,18}$",
        maxLength: 19,
        description:
          "Administration aggregate version; the ETag of GET /api/v1/admin/users/{subjectId} binds it.",
      },
    },
    required: [
      "id",
      "displayName",
      "status",
      "eligibility",
      "email",
      "lastSignInAt",
      "administrator",
      "activeSessions",
      "activeApiKeys",
      "suspendedAt",
      "invitation",
      "version",
    ],
    additionalProperties: false,
  },
  AdminUserPage: page("AdminUser"),
  AuditRecord: {
    type: "object",
    description:
      "DG-499: one row of the audit record, for administrators only, as stored: who did what to which resource, when, under which request, and the row's details. details is user data (reasons, ticket references, names): show it as text, never follow it.",
    properties: {
      id: uuidSchema,
      createdAt: {
        type: "string",
        format: "date-time",
        maxLength: 64,
        description: "When the row was written (UTC, microseconds).",
      },
      action: { type: "string", minLength: 1, maxLength: 256 },
      actor: {
        type: "object",
        properties: {
          id: { ...uuidSchema, description: "Atlas subject ID." },
          displayName: { type: "string", maxLength: 256 },
        },
        required: ["id", "displayName"],
        additionalProperties: false,
      },
      resourceId: uuidSchema,
      resourceVersion: {
        anyOf: [{ ...count }, { type: "null" }],
      },
      requestId: { type: "string", minLength: 1, maxLength: 128 },
      apiKeyId: {
        anyOf: [uuidSchema, { type: "null" }],
        description: "The personal API key the action ran under, if any.",
      },
      details: {
        type: "object",
        description: "The row's details as stored (user data).",
        propertyNames: { type: "string", minLength: 1, maxLength: 200 },
        maxProperties: 1000,
        additionalProperties: {},
      },
    },
    required: [
      "id",
      "createdAt",
      "action",
      "actor",
      "resourceId",
      "resourceVersion",
      "requestId",
      "apiKeyId",
      "details",
    ],
    additionalProperties: false,
  },
  AuditRecordPage: {
    type: "object",
    properties: {
      items: {
        type: "array",
        items: { $ref: "#/components/schemas/AuditRecord" },
        maxItems: 100,
      },
      nextCursor: { type: ["string", "null"], maxLength: 4096 },
      to: {
        type: "string",
        format: "date-time",
        maxLength: 64,
        description:
          "The effective upper bound (exclusive) of this export: the requested to, or now, but never later than five minutes ago.",
      },
    },
    required: ["items", "nextCursor", "to"],
    additionalProperties: false,
  },
  AdminDirectoryEntry: {
    type: "object",
    description:
      "An enabled member of the configured tenant found in the company directory (never a guest or a disabled account), for administrators only.",
    properties: {
      type: { const: "user" },
      tenantId: uuidSchema,
      objectId: uuidSchema,
      displayName: { type: "string", minLength: 1, maxLength: 256 },
      mail: { type: ["string", "null"], maxLength: 320 },
      subjectId: {
        anyOf: [uuidSchema, { type: "null" }],
        description:
          "Atlas subject ID (AdminUser.id) when Atlas already knows the person, else null.",
      },
      access: {
        type: "string",
        enum: ["invited", "group", "none"],
        description:
          "invited: holds an active Atlas invitation; group: member of a configured eligibility group (live directory check); none: cannot sign in to Atlas yet. invited wins over group.",
      },
    },
    required: [
      "type",
      "tenantId",
      "objectId",
      "displayName",
      "mail",
      "subjectId",
      "access",
    ],
    additionalProperties: false,
  },
  AdminDirectoryPage: {
    type: "object",
    properties: {
      items: {
        type: "array",
        items: { $ref: "#/components/schemas/AdminDirectoryEntry" },
        maxItems: 25,
      },
    },
    required: ["items"],
    additionalProperties: false,
  },
  InvitationRequest: {
    type: "object",
    properties: { person: { $ref: "#/components/schemas/OwnerSelection" } },
    required: ["person"],
    additionalProperties: false,
  },
  EmailInvitationRequest: {
    type: "object",
    description:
      "DG-397 B3 (1.30.0): the address to invite on a personal sign-in deployment. Trimmed and compared case-insensitively.",
    properties: {
      email: { type: "string", minLength: 3, maxLength: 254 },
    },
    required: ["email"],
    additionalProperties: false,
  },
  EmailInvitation: {
    type: "object",
    description:
      "DG-397 B3 (1.30.0): an open invitation by email address. The person's first Google sign-in with that address, verified by Google, creates their account and consumes it.",
    properties: {
      id: uuidSchema,
      email: { type: "string", minLength: 3, maxLength: 254 },
      invitedBy: uuidSchema,
      invitedByName: {
        anyOf: [{ type: "string", maxLength: 256 }, { type: "null" }],
      },
      invitedAt: { type: "string", format: "date-time", maxLength: 64 },
    },
    required: ["id", "email", "invitedBy", "invitedByName", "invitedAt"],
    additionalProperties: false,
  },
  EmailInvitationCreated: {
    type: "object",
    description:
      "DG-398 (1.36.0, contract E mail criterion 3): the new open invitation and how it reaches the person. `delivery` `sent`: the system sender accepted the invitation email, which carries the link; no `link` here. `copy-link`: the deployment sends no email (`ATLAS_MAIL=none`); `not-sent`: email is configured but this invitation was not sent (no usable sender, the sending limit, or a refusal). Both carry `link`, the one-time invitation link to pass on; it is shown only in this answer, never stored, logged or audited (Atlas keeps its token's SHA-256 hash). Opening it lets the invited person choose a password. Without a configured public origin there is no link and only Google sign-in admits the person.",
    properties: {
      id: uuidSchema,
      email: { type: "string", minLength: 3, maxLength: 254 },
      invitedBy: uuidSchema,
      invitedByName: {
        anyOf: [{ type: "string", maxLength: 256 }, { type: "null" }],
      },
      invitedAt: { type: "string", format: "date-time", maxLength: 64 },
      delivery: { enum: ["sent", "copy-link", "not-sent"] },
      link: { type: "string", format: "uri", minLength: 8, maxLength: 2048 },
    },
    required: [
      "id",
      "email",
      "invitedBy",
      "invitedByName",
      "invitedAt",
      "delivery",
    ],
    additionalProperties: false,
  },
  EmailInvitationPage: {
    type: "object",
    description:
      "DG-397 B3 (1.30.0): the open email invitations, oldest first, at most 500.",
    properties: {
      items: {
        type: "array",
        items: { $ref: "#/components/schemas/EmailInvitation" },
        maxItems: 500,
      },
    },
    required: ["items"],
    additionalProperties: false,
  },
  SuspensionRequest: {
    type: "object",
    properties: {
      reason: singleLine(
        500,
        "Why the person is suspended; recorded in the audit. One line, no control characters.",
      ),
    },
    required: ["reason"],
    additionalProperties: false,
  },
  AdministratorRoleRequest: {
    type: "object",
    properties: { granted: { type: "boolean" } },
    required: ["granted"],
    additionalProperties: false,
  },
  SignOutResult: {
    type: "object",
    properties: { revokedSessions: count, revokedApiKeys: count },
    required: ["revokedSessions", "revokedApiKeys"],
    additionalProperties: false,
  },
  InvitationEmailResult: {
    description:
      "Either Microsoft Graph accepted the invitation email for delivery from the administrator's own mailbox (owner decision 2026-10-11): `recipient` is the address the directory gives for the person, mail, else user principal name. Or (DG-403, 1.24.0, contract E1 criterion 3) the deployment sends no email (`ATLAS_MAIL=none`): `status` `not-sent` and `link`, the configured public origin the person signs in at, for the administrator to pass on with the copied invitation; nothing was sent, limited or audited.",
    oneOf: [
      {
        type: "object",
        properties: {
          recipient: { type: "string", minLength: 3, maxLength: 320 },
        },
        required: ["recipient"],
        additionalProperties: false,
      },
      {
        type: "object",
        properties: {
          status: { const: "not-sent" },
          link: {
            type: "string",
            format: "uri",
            minLength: 8,
            maxLength: 2048,
          },
        },
        required: ["status", "link"],
        additionalProperties: false,
      },
    ],
  },
  OrphanedFolder: {
    type: "object",
    description:
      "A team folder whose explicit owners on its inherited path are all last known ineligible or suspended by an administrator other than the caller, with no owner group. Metadata only. DG-262: a project folder in Public › Projects is also listed when its project's owner is suspended, even if the folder has another explicit owner.",
    properties: {
      id: { type: "string", minLength: 1, format: "uuid", maxLength: 4096 },
      name: { type: "string", minLength: 1, maxLength: 4096 },
      formerOwners: {
        type: "array",
        items: {
          type: "object",
          properties: {
            displayName: { type: "string", minLength: 1, maxLength: 256 },
          },
          required: ["displayName"],
          additionalProperties: false,
        },
        minItems: 1,
        maxItems: 1000,
      },
      etag: {
        $ref: "#/components/schemas/MutationETag",
        description:
          "Folder ETag; send it as If-Match to POST /api/v1/recovery/{resourceId}/owner.",
      },
      projectDocumentId: {
        type: "string",
        format: "uuid",
        maxLength: 36,
        description:
          "DG-262: the project file of a project folder in Public › Projects whose owner is suspended, so an administrator can hand the project to a new owner (PUT /api/v1/projects/{documentId}/owner); absent for any other folder.",
      },
    },
    required: ["id", "name", "formerOwners", "etag"],
    additionalProperties: false,
  },
  OrphanedFolderPage: page("OrphanedFolder"),
  // DG-198 bulk actions (owner decision 2026-10-24).
  BulkSuspensionRequest: {
    type: "object",
    description:
      "Suspend several people in one request, all or nothing, each under the ETag from their GET /api/v1/admin/users/{subjectId}.",
    properties: {
      reason: singleLine(
        500,
        "Why the people are suspended; recorded in each person's audit row. One line, no control characters.",
      ),
      people: {
        type: "array",
        minItems: 1,
        maxItems: ADMIN_BULK_LIMIT,
        items: {
          type: "object",
          properties: {
            subjectId: { ...uuidSchema, description: "AdminUser.id." },
            etag: {
              $ref: "#/components/schemas/MutationETag",
              description:
                "The person's administration ETag, as If-Match on the single-person route.",
            },
          },
          required: ["subjectId", "etag"],
          additionalProperties: false,
        },
        description: "Distinct people; a repeated subjectId is 400.",
      },
    },
    required: ["reason", "people"],
    additionalProperties: false,
  },
  BulkSuspensionResult: {
    type: "object",
    properties: {
      items: {
        type: "array",
        maxItems: ADMIN_BULK_LIMIT,
        description: "One entry per requested person, in request order.",
        items: {
          type: "object",
          properties: {
            user: { $ref: "#/components/schemas/AdminUser" },
            etag: {
              $ref: "#/components/schemas/MutationETag",
              description: "The person's new administration ETag.",
            },
          },
          required: ["user", "etag"],
          additionalProperties: false,
        },
      },
    },
    required: ["items"],
    additionalProperties: false,
  },
  BulkSignOutRequest: {
    type: "object",
    description:
      "Sign several people out in one request, all or nothing. No ETags, like the single-person sign-out.",
    properties: {
      people: {
        type: "array",
        minItems: 1,
        maxItems: ADMIN_BULK_LIMIT,
        uniqueItems: true,
        items: { ...uuidSchema, description: "AdminUser.id." },
      },
    },
    required: ["people"],
    additionalProperties: false,
  },
  BulkSignOutResult: {
    type: "object",
    properties: {
      items: {
        type: "array",
        maxItems: ADMIN_BULK_LIMIT,
        description: "One entry per requested person, in request order.",
        items: {
          type: "object",
          properties: {
            subjectId: uuidSchema,
            revokedSessions: count,
            revokedApiKeys: count,
          },
          required: ["subjectId", "revokedSessions", "revokedApiKeys"],
          additionalProperties: false,
        },
      },
    },
    required: ["items"],
    additionalProperties: false,
  },
});

const ajv = new Ajv2020({ strict: true, allErrors: false });
addFormats(ajv);
ajv.addSchema({
  $id: "urn:atlas:managed-administration:v1",
  $defs: JSON.parse(
    JSON.stringify({
      ...ADMINISTRATION_SCHEMAS,
      MutationETag: contract.components.schemas.MutationETag,
      SubjectDisplay: contract.components.schemas.SubjectDisplay,
      OwnerSelection: contract.components.schemas.OwnerSelection,
    }).replaceAll("#/components/schemas/", "#/$defs/"),
  ),
});
const validators = Object.fromEntries(
  [...Object.keys(ADMINISTRATION_SCHEMAS)].map((name) => [
    name,
    ajv.compile({ $ref: `urn:atlas:managed-administration:v1#/$defs/${name}` }),
  ]),
);
/**
 * Strict validation of an administration response model. A response that
 * fails it is a server defect (`unavailable`), never sent.
 */
export function validateAdministrationModel(name, value) {
  if (!validators[name]?.(value)) throw new StoreError("unavailable");
  return value;
}
/** Strict validation of a request body (`invalid-input` when it fails). */
function validateAdministrationRequest(name, value) {
  if (!validators[name]?.(value)) throw new StoreError("invalid-input");
  return value;
}

/**
 * Strong ETag of a person's administration aggregate. A different domain
 * string from folder/document/proposal ETags, so none can stand in for it.
 */
export function adminUserEtag({ tenantId, id, version }) {
  requireUuid(tenantId);
  requireUuid(id);
  if (typeof version !== "string" || !/^[1-9][0-9]{0,18}$/.test(version))
    throw new StoreError("invalid-input");
  return `"${createHash("sha256")
    .update(JSON.stringify(["atlas.admin-user.etag.v1", tenantId, id, version]))
    .digest("base64url")}"`;
}

/** C0, DEL and C1 control characters, including line breaks and tabs. */
const control = (character) => {
  const code = character.codePointAt(0);
  return code < 32 || (code >= 127 && code <= 159);
};
/** One line of 1..max code points, well formed, not only whitespace. */
export function administrationText(value, max) {
  if (typeof value !== "string" || !value.isWellFormed())
    throw new StoreError("invalid-input");
  const characters = [...value];
  if (
    characters.length > max ||
    characters.some(control) ||
    !/[^\s]/u.test(value)
  )
    throw new StoreError("invalid-input");
  return value;
}
function suspensionReason(input) {
  closedInput(input, ["reason"]);
  validateAdministrationRequest("SuspensionRequest", input);
  return administrationText(input.reason, 500);
}
/** DG-198: `{reason, people:[{subjectId,etag}]}`, distinct people. */
function bulkSuspension(input) {
  closedInput(input, ["reason", "people"]);
  validateAdministrationRequest("BulkSuspensionRequest", input);
  const reason = administrationText(input.reason, 500);
  const people = input.people.map((entry) => {
    closedInput(entry, ["subjectId", "etag"]);
    return {
      subjectId: requireUuid(entry.subjectId),
      etag: validateIfMatch(entry.etag),
    };
  });
  distinct(people.map((p) => p.subjectId));
  return { reason, people };
}
/** DG-198: `{people:[subjectId]}`, distinct people. */
function bulkSignOut(input) {
  closedInput(input, ["people"]);
  validateAdministrationRequest("BulkSignOutRequest", input);
  return distinct(input.people.map(requireUuid));
}
function distinct(ids) {
  if (new Set(ids).size !== ids.length) throw new StoreError("invalid-input");
  return ids;
}
/** Subject IDs in lock order, so concurrent bulk requests cannot deadlock. */
const lockOrder = (ids) => [...ids].sort();
function roleRequest(input) {
  closedInput(input, ["granted"]);
  validateAdministrationRequest("AdministratorRoleRequest", input);
  return input.granted;
}
/** The directory user an invitation names (closed `InvitationRequest`). */
function invitationPerson(input, tenantId) {
  closedInput(input, ["person"]);
  validateAdministrationRequest("InvitationRequest", input);
  closedInput(input.person, ["type", "tenantId", "objectId"]);
  requireUuid(input.person.tenantId);
  requireUuid(input.person.objectId);
  // Only people of the configured tenant can be invited.
  if (input.person.tenantId.toLowerCase() !== tenantId)
    throw new StoreError("conflict");
  return input.person.objectId.toLowerCase();
}
/** The address an email invitation names (closed `EmailInvitationRequest`). */
function emailInvitationAddress(input) {
  closedInput(input, ["email"]);
  validateAdministrationRequest("EmailInvitationRequest", input);
  const email = normaliseInvitationEmail(input.email);
  if (email === null) throw new StoreError("invalid-input");
  return email;
}
function pageArguments(position, limit) {
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100)
    throw new StoreError("invalid-input");
  if (position !== null) requireUuid(position);
}
const DATE_TIME =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?(Z|[+-]\d{2}:\d{2})$/;
function auditTime(value) {
  if (typeof value !== "string" || !DATE_TIME.test(value))
    throw new StoreError("invalid-input");
  const time = Date.parse(value);
  if (!Number.isFinite(time)) throw new StoreError("invalid-input");
  return time;
}
/**
 * DG-499: the audit export's filters, checked: `from` required, `to`
 * optional and not before `from`, an action prefix of printable text, a
 * person's UUID. Times as epoch milliseconds.
 */
function auditFilters({ from, to, actionPrefix, actorId }) {
  const start = auditTime(from),
    end = to === null || to === undefined ? null : auditTime(to);
  if (end !== null && end < start) throw new StoreError("invalid-input");
  if (
    actionPrefix !== null &&
    actionPrefix !== undefined &&
    (typeof actionPrefix !== "string" ||
      !actionPrefix.length ||
      actionPrefix.length > AUDIT_ACTION_PREFIX_MAX ||
      [...actionPrefix].some(
        (ch) => ch.codePointAt(0) < 32 || ch.codePointAt(0) === 127,
      ))
  )
    throw new StoreError("invalid-input");
  if (actorId !== null && actorId !== undefined) requireUuid(actorId);
  return {
    from: start,
    to: end,
    actionPrefix: actionPrefix ?? null,
    actorId: actorId ?? null,
  };
}
/** DG-499: a decoded audit export position `{createdAt, id, until}`. */
function auditPosition(position) {
  if (
    !position ||
    typeof position !== "object" ||
    Object.keys(position).length !== 3
  )
    throw new StoreError("invalid-input");
  auditTime(position.createdAt);
  auditTime(position.until);
  requireUuid(position.id);
  return {
    createdAt: position.createdAt,
    id: position.id,
    until: position.until,
  };
}
/** Denials of `evaluateAdministration` as service errors. */
function requireAdministration(decision) {
  if (decision.allowed) return;
  const code = decision.code;
  throw new StoreError(
    code === "authentication-required"
      ? code
      : ["gate-closed", "forbidden", "not-found"].includes(code)
        ? "not-found"
        : [
              "self-action",
              "state-conflict",
              "target-ineligible",
              "group-administrator",
              "last-administrator",
            ].includes(code)
          ? "conflict"
          : "unavailable",
  );
}
function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value && typeof value === "object")
    return `{${Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`)
      .join(",")}}`;
  return JSON.stringify(value);
}

// DG-398: an invitation link's token, 256 random bits (base64url), and the
// hash stored for it (SHA-256, lower-case hex; migration 116).
const INVITATION_TOKEN_BYTES = 32;
export const invitationTokenHash = (token) =>
  createHash("sha256").update(token, "utf8").digest("hex");

/**
 * DG-399 B2 (contract 1.48.0): the store code of an email invitation refused
 * because the deployment admits by directory groups (single sign-on) and has
 * no Google sign-in, so the invitation could never be used. HTTP 409
 * `email-invitations-off` (`routes/admin.mjs`).
 */
export const EMAIL_INVITATIONS_OFF = "email-invitations-off";

/**
 * DG-398: a new email invitation's link token (256 random bits, base64url),
 * or null when there is no link: no public origin to link to, or a
 * deployment that does not admit by invitation (`admissionPolicy`; single
 * sign-on admits by directory groups and has no accept route). DG-509: also
 * null while email and password are the owner's alone (`passwordSignIn`
 * false): the link's form sets a password nobody else may sign in with, so
 * the invited person signs in with Google under that address instead.
 */
export function newInvitationToken({
  invitationOrigin,
  admissionPolicy,
  passwordSignIn = true,
}) {
  return invitationOrigin &&
    admissionPolicy === "invitation" &&
    passwordSignIn !== false
    ? randomBytes(INVITATION_TOKEN_BYTES).toString("base64url")
    : null;
}

/**
 * DG-398 (contract E mail criterion 3): how a new email invitation reaches
 * the person, `{delivery, link?}`. `copy-link` when the deployment sends no
 * email, `not-sent` when it sends but this one did not go (no usable
 * sender, the per-administrator and per-invitee limit, a design or send
 * failure), both with the link to pass on; `sent` once the system sender
 * accepted it. Never throws: the invitation is already committed. `token`
 * null (`newInvitationToken`: no public origin to link to, or a deployment
 * that does not admit by invitation) is `not-sent` without a link.
 */
export async function deliverEmailInvitation({
  mailer,
  emailLimit,
  invitationOrigin,
  actorId,
  invitation,
  token,
}) {
  if (token === null) return { delivery: "not-sent" };
  const link = `${invitationOrigin}/sign-in#invitation=${invitation.id}.${token}`;
  if (mailOff(mailer)) return { delivery: "copy-link", link };
  const notSent = { delivery: "not-sent", link };
  if (!canSendMail(mailer)) return notSent;
  let message;
  try {
    message = accountInviteEmail({
      inviterName: invitation.invitedByName?.trim()
        ? invitation.invitedByName
        : "Your administrator",
      origin: invitationOrigin,
      link,
    });
  } catch {
    return notSent;
  }
  const release = emailLimit.reserve({
    administrator: actorId,
    invitee: invitation.id,
  });
  if (!release) return notSent;
  let outcome;
  try {
    outcome = await sendThroughMail(mailer, {
      from: senderFor(mailer, actorId),
      to: { invitation: invitation.email },
      message,
    });
  } catch {
    // Unknown whether it left: the reservation stays taken.
    return notSent;
  }
  if (outcome?.status === "sent") return { delivery: "sent" };
  if (outcome?.status !== "uncertain") release();
  return notSent;
}

/**
 * `createAdminServices({store,tenantId,clock?,limits?,readBudget?,
 * administratorEvidence?,credentialRevocations?,directory?,
 * principalSearchLimiter?,invitationOrigin?,invitationEmailLimit?,
 * admissionPolicy?})`.
 *
 * - `invitationOrigin`: the configured public origin the invitation email
 *   names (never a request header); without it, or without a directory that
 *   can send mail, `sendInvitationEmail` answers `unavailable`.
 * - `admissionPolicy`: the identity's admission form (DG-398); a new email
 *   invitation has a link only under `invitation`.
 * - `invitationEmailLimit`: `createInvitationEmailLimit(...)`; default one
 *   per service instance over its clock.
 * - `administratorEvidence`: the group seam `{configured,groupObjectId,
 *   check({actor,now})}` (`createGroupAdministratorEvidence`); default none.
 * - `credentialRevocations`: `createCredentialRevocations()` registry shared
 *   with credential modules; default empty (0 revoked, 0 active keys).
 */
export function createAdminServices(config) {
  const {
    administratorEvidence,
    credentialRevocations = createCredentialRevocations(),
    // DG-130: the identity's directory (`identity.principals`) and the
    // directory search limit shared with people search. Without a directory
    // the invitation methods answer `unavailable`.
    directory,
    // DG-403: the mail port (mail.mjs); without one, today's Graph send
    // through `directory`.
    mail: configuredMail,
    principalSearchLimiter,
    invitationOrigin,
    invitationEmailLimit,
    // DG-398: the deployment's admission form; an email invitation carries
    // a link only under `invitation`.
    admissionPolicy,
    // DG-399 B2: whether Google sign-in is configured. With single sign-on
    // (`admissionPolicy` directory-groups) an email invitation has no link,
    // and only a Google sign-in with that address can ever use it.
    googleSignIn = false,
    // DG-509: whether email and password are offered to everyone; false
    // leaves them to the owner, and an email invitation then has no link.
    passwordSignIn = true,
    // DG-397 (DG-396 carry-over 4): the composed identity's kind, recorded
    // as `identity_provider` of a person an invitation creates. Absent: the
    // repository default (`entra`).
    identityProvider,
    // DG-597: how long a written audit row waits before an export shows it.
    // Only the development harness passes another value (its composition
    // seam), so the browser walk need not wait five minutes; a deployment
    // always keeps AUDIT_EXPORT_SETTLE_MS (start.mjs passes no seams).
    auditExportSettleMs = AUDIT_EXPORT_SETTLE_MS,
    ...serviceConfig
  } = config;
  if (!Number.isSafeInteger(auditExportSettleMs) || auditExportSettleMs < 0)
    throw new TypeError("auditExportSettleMs must be a whole number of ms.");
  const mailer = mailOf({ mail: configuredMail }, directory);
  const c = createServiceContext({ ...serviceConfig, administratorEvidence }),
    { store, settings } = c,
    // DG-504: the optional Idempotency-Key of the invitation email.
    emailKeys = createEmailKeys(c),
    tenantId = settings.tenantId,
    administrators = createAdministratorAuthority({
      tenantId,
      groupEvidence: administratorEvidence,
    });
  if (
    typeof credentialRevocations?.revokeAll !== "function" ||
    typeof credentialRevocations?.countActive !== "function"
  )
    throw new Error(
      "Administration requires a credential revocation registry.",
    );
  const adminGroupId = administrators.groupObjectId;
  const searchLimit =
    principalSearchLimiter ?? createPrincipalSearchLimit({}, c.clock);
  const emailLimit =
    invitationEmailLimit ?? createInvitationEmailLimit({ clock: c.clock });
  const requireDirectory = (operation) => {
    if (typeof directory?.[operation] !== "function")
      throw new StoreError("unavailable");
    return directory;
  };

  function adminUser(record, activeApiKeys) {
    return validateAdministrationModel("AdminUser", {
      id: record.id,
      displayName: record.displayName,
      status: record.suspendedAt === null ? "active" : "suspended",
      eligibility: record.eligibility,
      email: record.email ?? null,
      lastSignInAt: record.lastSignInAt,
      administrator: {
        group: record.groupMember,
        atlas: record.atlasAdministrator,
      },
      activeSessions: record.activeSessions,
      activeApiKeys,
      suspendedAt: record.suspendedAt,
      invitation: record.invitation ?? null,
      version: record.adminVersion,
    });
  }
  /** Administrator authority outside any decision (pre-checks). */
  async function requireAdministrator(tx, actor, state) {
    if (!(await administrators.evidence(tx, { actor, now: state.now })))
      throw new StoreError("not-found");
  }
  async function current(tx, state, subjectId) {
    const now = new Date(state.now),
      record = await tx.administration.user({
        tenantId,
        id: subjectId,
        adminGroupId,
        now,
      });
    if (!record) throw new StoreError("not-found");
    const [keys] = await credentialRevocations.countActive(tx, {
      subjectIds: [subjectId],
      now,
    });
    return {
      value: adminUser(record, keys),
      etag: adminUserEtag({
        tenantId,
        id: subjectId,
        version: record.adminVersion,
      }),
    };
  }
  async function decide(
    tx,
    actor,
    state,
    action,
    { subjectId = null, operation = {}, countAdministrators = false } = {},
  ) {
    const facts = await loadAdministrationFacts(tx, {
      tenantId,
      actor,
      now: state.now,
      action,
      authority: administrators,
      readBudget: state.readBudget,
      subjectId,
      countAdministrators,
    });
    requireAdministration(
      evaluateAdministration({
        actor,
        action,
        facts,
        operation: subjectId === null ? operation : { ...operation, subjectId },
        now: state.now,
      }),
    );
    return facts;
  }
  /**
   * Administrator authority first, so a non-administrator learns neither
   * whether the person exists nor whether an ETag is current. Then the row
   * lock on the person's administration aggregate, a session refresh after
   * the lock wait, and the If-Match check against the locked version.
   */
  async function lockTarget(tx, actor, state, subjectId, ifMatch) {
    if (!(await administrators.evidence(tx, { actor, now: state.now })))
      throw new StoreError("not-found");
    const locked = await tx.administration.lock({ tenantId, id: subjectId });
    if (!locked) throw new StoreError("not-found");
    await c.refresh(tx, actor, state);
    if (
      ifMatch !== undefined &&
      ifMatch !==
        adminUserEtag({ tenantId, id: subjectId, version: locked.adminVersion })
    )
      throw new StoreError("precondition-failed");
    return locked;
  }

  /**
   * The suspension writes of one locked, decided person: every credential
   * and session revoked, the suspension recorded under the locked version,
   * one audit row and `access.revoked`. Shared by `suspend` and
   * `bulkSuspend`, so both apply the same effect.
   */
  async function applySuspension(
    tx,
    actor,
    state,
    { subjectId, locked, reason, audit },
  ) {
    const now = new Date(state.now);
    const revokedApiKeys = await credentialRevocations.revokeAll(tx, {
      subjectId,
      now,
      reason: "suspension",
    });
    const revokedSessions = await tx.sessions.revokeAll({ subjectId, now });
    const version = await tx.administration.setSuspension({
      tenantId,
      id: subjectId,
      expectedVersion: locked.adminVersion,
      suspension: { by: actor.id, reason },
    });
    await tx.audit.append({
      ...audit,
      resourceId: subjectId,
      resourceVersion: version,
      details: { reason, revokedSessions, revokedApiKeys },
    });
    tx.outbox.enqueue({
      type: "access.revoked",
      resourceId: subjectId,
      requestId: audit.requestId,
    });
  }
  /** Forced sign-out writes of one locked, decided person (`signOut`, `bulkSignOut`). */
  async function applySignOut(tx, state, { subjectId, audit }) {
    const now = new Date(state.now);
    const revokedApiKeys = await credentialRevocations.revokeAll(tx, {
      subjectId,
      now,
      reason: "sign-out",
    });
    const revokedSessions = await tx.sessions.revokeAll({ subjectId, now });
    await tx.audit.append({
      ...audit,
      resourceId: subjectId,
      details: { revokedSessions, revokedApiKeys },
    });
    tx.outbox.enqueue({
      type: "access.revoked",
      resourceId: subjectId,
      requestId: audit.requestId,
    });
    return { revokedSessions, revokedApiKeys };
  }

  /** Operator bootstrap plan (no administrator authority involved). */
  async function operatorPlan(tx, state, actor, request) {
    const now = new Date(state.now),
      target = await tx.administration.findByObject({
        tenantId,
        objectId: request.objectId,
        adminGroupId,
        now,
      });
    // The person must have signed in once: Atlas never invents a subject or
    // a display name.
    if (!target) throw new StoreError("not-found");
    const effect = request.granted
      ? target.atlasAdministrator
        ? "none"
        : "grant"
      : target.atlasAdministrator
        ? "revoke"
        : "none";
    if (
      effect === "grant" &&
      (target.suspendedAt !== null || target.eligibility !== "eligible")
    )
      throw new StoreError("conflict");
    const others = await tx.administration.countAtlasAdministrators({
        tenantId,
        excludeId: target.id,
      }),
      counts = (holds) =>
        others +
        (holds &&
        target.suspendedAt === null &&
        target.eligibility !== "ineligible"
          ? 1
          : 0);
    const plan = {
      planVersion: 1,
      tenantId,
      operatorId: actor.id,
      action: request.granted ? "grant" : "revoke",
      effect,
      target: {
        subjectId: target.id,
        objectId: target.objectId,
        displayName: target.displayName,
        status: target.suspendedAt === null ? "active" : "suspended",
        eligibility: target.eligibility,
        administrator: {
          group: target.groupMember,
          atlas: target.atlasAdministrator,
        },
        version: target.adminVersion,
      },
      atlasAdministrators: {
        before: counts(target.atlasAdministrator),
        after: counts(
          effect === "grant" ||
            (effect === "none" && target.atlasAdministrator),
        ),
      },
      administratorGroupConfigured: administrators.groupConfigured,
      reason: request.reason,
      ticketReference: request.ticketReference,
    };
    return {
      plan,
      planDigest: `sha256:${createHash("sha256").update(canonicalJson(plan)).digest("hex")}`,
    };
  }
  /**
   * DG-397 B3: invitations by email address, only on a personal sign-in
   * deployment (the routes answer 503 elsewhere). Untargeted action
   * `admin.email-invitation.manage`; anyone but an administrator gets
   * `not-found`. Inviting an address that already has an open invitation is
   * `conflict` (the partial unique index of schema 110); cancelling one
   * that is not open is `not-found`.
   */
  function emailInvitations() {
    // A function declaration, so the revocation-window checker follows
    // each call of it to its unconditional gate (c.authenticate first).
    async function manageEmailInvitations(tx, actor) {
      const state = await c.authenticate(tx, actor);
      await decide(tx, actor, state, "admin.email-invitation.manage");
      return state;
    }
    const page = (items) =>
      validateAdministrationModel("EmailInvitationPage", { items });
    return {
      async listEmailInvitations({ actor }) {
        return store.read(async (tx) => {
          await manageEmailInvitations(tx, actor);
          return page(
            await tx.administration.openEmailInvitations({ tenantId }),
          );
        });
      },
      async inviteEmail({ actor, input, requestId }) {
        // DG-399 B2 (contract 1.48.0): with single sign-on and no Google
        // sign-in, nothing could ever use the invitation (no link, no accept
        // route, no Google): refuse it before any store work, so no row and
        // no audit record. It is a fact of the configuration, which the
        // public methods answer (`sso`) states too; over HTTP the
        // administrator gate still answers anyone else 404 first.
        if (admissionPolicy === "directory-groups" && googleSignIn !== true)
          throw new StoreError(EMAIL_INVITATIONS_OFF);
        const email = emailInvitationAddress(input);
        const audit = commandAudit(
          actor,
          ADMIN_AUDIT_ACTIONS.emailInvite,
          requestId,
        );
        // DG-398: the link's secret. Only its SHA-256 hash is stored; the
        // token is in this answer or the email, never in a log or audit.
        const token = newInvitationToken({
          invitationOrigin,
          admissionPolicy,
          passwordSignIn,
        });
        const created = await store.transaction(async (tx) => {
          await manageEmailInvitations(tx, actor);
          const invitation = await tx.administration.inviteEmail({
            tenantId,
            email,
            invitedBy: actor.id,
            tokenHash: token === null ? null : invitationTokenHash(token),
          });
          await tx.audit.append({
            ...audit,
            resourceId: invitation.id,
            details: {},
          });
          return invitation;
        });
        // After the commit: a delivery problem never undoes the invitation
        // and never answers a server error (contract E mail criterion 3).
        const delivered = await deliverEmailInvitation({
          mailer,
          emailLimit,
          invitationOrigin,
          actorId: actor.id,
          invitation: created,
          token,
        });
        return {
          value: validateAdministrationModel("EmailInvitationCreated", {
            ...created,
            ...delivered,
          }),
          status: 201,
        };
      },
      async cancelEmailInvitation({ actor, invitationId, requestId }) {
        requireUuid(invitationId);
        const audit = commandAudit(
          actor,
          ADMIN_AUDIT_ACTIONS.emailUninvite,
          requestId,
        );
        const cancelled = await store.transaction(async (tx) => {
          await manageEmailInvitations(tx, actor);
          const ended = await tx.administration.cancelEmailInvitation({
            tenantId,
            id: invitationId,
            cancelledBy: actor.id,
          });
          await tx.audit.append({
            ...audit,
            resourceId: ended.id,
            details: {},
          });
          return ended;
        });
        return {
          value: validateAdministrationModel("EmailInvitation", cancelled),
        };
      },
    };
  }
  function operatorRequest({ objectId, granted, reason, ticketReference }) {
    requireUuid(objectId);
    if (typeof granted !== "boolean") throw new StoreError("invalid-input");
    return {
      objectId,
      granted,
      reason: administrationText(reason, 500),
      ticketReference: administrationText(ticketReference, 200),
    };
  }

  return Object.freeze({
    /**
     * Administrator check for routes, before any parameter, query, header or
     * body validation, so a non-administrator gets the same `not-found` for
     * every request. The methods below decide again in their own transaction.
     */
    async gate({ actor }) {
      return store.read(async (tx) => {
        const state = await c.authenticate(tx, actor);
        if (!(await administrators.evidence(tx, { actor, now: state.now })))
          throw new StoreError("not-found");
        return true;
      });
    },
    /**
     * DG-382: `admin.render-service.read` (untargeted) for the render service status read,
     * decided like every administration action; anyone else `not-found`.
     */
    ...(identityProvider === "better-auth" ? emailInvitations() : {}),
    async authorizeRenderServiceRead({ actor }) {
      return store.read(async (tx) => {
        const state = await c.authenticate(tx, actor);
        await decide(tx, actor, state, "admin.render-service.read");
        return true;
      });
    },
    /**
     * People of the tenant in subject-ID order, filtered by `status`
     * (`active`, `suspended` or `all`). Internal page
     * `{items:AdminUser[],nextPosition,exhausted,policyVersion}` with a
     * one-item look-ahead and no totals.
     */
    async listUsers({ actor, status = "all", position = null, limit = 50 }) {
      if (!ADMIN_USER_STATUSES.includes(status))
        throw new StoreError("invalid-input");
      pageArguments(position, limit);
      return store.read(async (tx) => {
        const state = await c.authenticate(tx, actor);
        await decide(tx, actor, state, "admin.user.list");
        const ids = await tx.administration.listUserIds({
            tenantId,
            status,
            after: position,
            limit: limit + 1,
          }),
          pageIds = ids.slice(0, limit),
          now = new Date(state.now),
          records = await tx.administration.users({
            tenantId,
            ids: pageIds,
            adminGroupId,
            now,
          });
        if (records.length !== pageIds.length)
          throw new StoreError("unavailable");
        const keys = await credentialRevocations.countActive(tx, {
          subjectIds: pageIds,
          now,
        });
        const exhausted = ids.length <= limit;
        return {
          items: records.map((record, i) => adminUser(record, keys[i])),
          nextPosition: exhausted ? null : pageIds.at(-1),
          exhausted,
          policyVersion: String(tx.policyEpoch),
        };
      });
    },
    /**
     * DG-499: one page of the audit record, oldest first, rows written in
     * [from, to) whose action starts with `actionPrefix` and whose actor is
     * `actorId` (each optional). `to` defaults to now and is clamped to
     * the settle time (AUDIT_EXPORT_SETTLE_MS unless the development
     * harness passed another) before now; the first page fixes it, and the
     * position carries it to every later page. Decided as
     * `admin.audit.read`; anyone else `not-found`. Every page appends one
     * `admin.audit.read` row (filters and the number of rows returned) in
     * the same transaction as the read, so a page whose audit row is not
     * written returns nothing. Internal page
     * `{items,nextPosition,exhausted,policyVersion,to}`.
     */
    async listAudit({
      actor,
      from,
      to = null,
      actionPrefix = null,
      actorId = null,
      position = null,
      limit = 50,
      requestId,
    }) {
      const filters = auditFilters({ from, to, actionPrefix, actorId });
      if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100)
        throw new StoreError("invalid-input");
      const after = position === null ? null : auditPosition(position);
      const audit = commandAudit(
        actor,
        ADMIN_AUDIT_ACTIONS.auditRead,
        requestId,
      );
      return store.transaction(async (tx) => {
        const state = await c.authenticate(tx, actor);
        await decide(tx, actor, state, "admin.audit.read");
        const until =
          after?.until ??
          new Date(
            Math.min(
              filters.to ?? Infinity,
              new Date(state.now).getTime() - auditExportSettleMs,
            ),
          ).toISOString();
        const rows =
          filters.from < Date.parse(until)
            ? await tx.audit.page({
                tenantId,
                from: new Date(filters.from).toISOString(),
                to: until,
                actionPrefix: filters.actionPrefix,
                actorId: filters.actorId,
                after,
                limit: limit + 1,
              })
            : [];
        const items = rows.slice(0, limit),
          exhausted = rows.length <= limit,
          last = items.at(-1);
        await tx.audit.append({
          ...audit,
          resourceId: actor.id,
          details: {
            from: new Date(filters.from).toISOString(),
            to: until,
            action: filters.actionPrefix,
            actorId: filters.actorId,
            returned: items.length,
            continued: after !== null,
          },
        });
        return {
          items: items.map((item) =>
            validateAdministrationModel("AuditRecord", item),
          ),
          nextPosition: exhausted
            ? null
            : { createdAt: last.createdAt, id: last.id, until },
          exhausted,
          policyVersion: String(tx.policyEpoch),
          to: until,
        };
      });
    },
    /** `{value:AdminUser,etag}` of one person. */
    async getUser({ actor, subjectId }) {
      requireUuid(subjectId);
      return store.read(async (tx) => {
        const state = await c.authenticate(tx, actor);
        await decide(tx, actor, state, "admin.user.read", { subjectId });
        return current(tx, state, subjectId);
      });
    },
    /**
     * Suspends a colleague under their administration If-Match: revokes
     * every credential (registered hooks) and every session, records who,
     * when and why, and emits `access.revoked`. Refuses oneself and an
     * already suspended person (`conflict`). Returns `{value,etag}`.
     */
    async suspend({ actor, subjectId, input, ifMatch, requestId }) {
      requireUuid(subjectId);
      const reason = suspensionReason(input);
      validateIfMatch(ifMatch);
      const audit = commandAudit(actor, ADMIN_AUDIT_ACTIONS.suspend, requestId);
      return store.transaction(
        async (tx) => {
          const state = await c.authenticate(tx, actor);
          const locked = await lockTarget(tx, actor, state, subjectId, ifMatch);
          await decide(tx, actor, state, "admin.user.suspend", { subjectId });
          await applySuspension(tx, actor, state, {
            subjectId,
            locked,
            reason,
            audit,
          });
          return current(tx, state, subjectId);
        },
        { policyMutation: true },
      );
    },
    /**
     * Administration directory search (DG-130): at most `limit` (1..25,
     * default 10) enabled members of the tenant by name or mail, each with
     * the Atlas subject when known and its access (`invited` over `group`
     * over `none`). Same switch (503 when principal search is off) and the
     * same per-credential and process-wide limit (`capacity-exceeded`) as
     * people search; the administrator decision is repeated after the
     * directory answered. Nothing is persisted or audited.
     */
    async searchDirectory({
      actor,
      query: rawQuery,
      limit = PRINCIPAL_SEARCH.defaultLimit,
    }) {
      const query = principalQuery(rawQuery);
      if (
        !Number.isSafeInteger(limit) ||
        limit < 1 ||
        limit > PRINCIPAL_SEARCH.maxLimit
      )
        throw new StoreError("invalid-input");
      await store.read(async (tx) => {
        const state = await c.authenticate(tx, actor);
        await decide(tx, actor, state, "admin.directory.search");
      });
      const search = requireDirectory("searchMembers");
      if (!searchLimit.take(actor.sessionId))
        throw new StoreError("capacity-exceeded");
      let found;
      try {
        found = await search.searchMembers({ query, limit });
      } catch (error) {
        if (directorySignInRequired(error)) throw error;
        throw new StoreError("unavailable", { cause: error });
      }
      if (
        !Array.isArray(found) ||
        found.length > limit ||
        found.some(
          (entry) =>
            entry?.tenantId !== tenantId || typeof entry.inGroup !== "boolean",
        ) ||
        new Set(found.map((entry) => entry.objectId)).size !== found.length
      )
        throw new StoreError("unavailable");
      return store.read(async (tx) => {
        const state = await c.authenticate(tx, actor);
        await decide(tx, actor, state, "admin.directory.search");
        const known = await tx.administration.byObjects({
          tenantId,
          objectIds: found.map((entry) => entry.objectId),
        });
        return {
          value: validateAdministrationModel("AdminDirectoryPage", {
            items: found.map((entry) => {
              const subject = known.get(entry.objectId);
              return {
                type: "user",
                tenantId: entry.tenantId,
                objectId: entry.objectId,
                displayName: entry.displayName,
                mail: entry.mail ?? null,
                subjectId: subject?.subjectId ?? null,
                access: subject?.invited
                  ? "invited"
                  : entry.inGroup
                    ? "group"
                    : "none",
              };
            }),
          }),
        };
      });
    },
    /**
     * Invites an enabled member of the tenant (DG-130). The live directory
     * answer decides first: no such user is `not-found`; a guest or a
     * disabled account is `conflict`. Inviting oneself, a suspended person
     * or someone already invited is `conflict`. Atlas records the person
     * when it does not know them yet (directory display name). Returns
     * `{value:AdminUser,etag,status:201}`; audited `admin.user.invite`.
     */
    async invite({ actor, input, requestId }) {
      const objectId = invitationPerson(input, tenantId);
      const audit = commandAudit(actor, ADMIN_AUDIT_ACTIONS.invite, requestId);
      const lookup = requireDirectory("member");
      // Refusals that need no directory work, before any directory work.
      await store.read(async (tx) => {
        const state = await c.authenticate(tx, actor);
        await requireAdministrator(tx, actor, state);
        if (objectId === actor.objectId) throw new StoreError("conflict");
        const known = await tx.administration.findByObject({
          tenantId,
          objectId,
          adminGroupId,
          now: new Date(state.now),
        });
        if (known && (known.suspendedAt !== null || known.invitation !== null))
          throw new StoreError("conflict");
      });
      let person;
      try {
        person = await lookup.member(objectId);
      } catch (error) {
        if (directorySignInRequired(error)) throw error;
        throw new StoreError("unavailable", { cause: error });
      }
      if (person?.status === "unknown") throw new StoreError("not-found");
      if (person?.status === "ineligible") throw new StoreError("conflict");
      if (
        person?.status !== "member" ||
        person.tenantId !== tenantId ||
        person.objectId !== objectId ||
        typeof person.displayName !== "string"
      )
        throw new StoreError("unavailable");
      const displayName = administrationText(person.displayName, 256);
      const result = await store.transaction(
        async (tx) => {
          const state = await c.authenticate(tx, actor);
          await requireAdministrator(tx, actor, state);
          const subject = await tx.subjects.upsert({
            tenantId,
            objectId,
            displayName,
            identityProvider,
          });
          const locked = await lockTarget(tx, actor, state, subject.id);
          await decide(tx, actor, state, "admin.user.invite", {
            subjectId: subject.id,
          });
          const { version } = await tx.administration.invite({
            tenantId,
            id: subject.id,
            expectedVersion: locked.adminVersion,
            invitedBy: actor.id,
          });
          await tx.audit.append({
            ...audit,
            resourceId: subject.id,
            resourceVersion: version,
            details: { inGroup: person.inGroup === true },
          });
          return current(tx, state, subject.id);
        },
        { policyMutation: true },
      );
      return { ...result, status: 201 };
    },
    /**
     * Cancels a person's active invitation under their administration
     * If-Match (DG-130); `conflict` when there is none. Unless a live
     * directory check confirms they are in an eligibility group, every
     * session and API key of theirs ends in the same transaction and the
     * loss of eligibility is recorded; an unreachable directory counts as
     * not confirmed. Returns `{value:AdminUser,etag}`; audited
     * `admin.user.uninvite`.
     */
    async cancelInvitation({ actor, subjectId, ifMatch, requestId }) {
      requireUuid(subjectId);
      validateIfMatch(ifMatch);
      const audit = commandAudit(
        actor,
        ADMIN_AUDIT_ACTIONS.uninvite,
        requestId,
      );
      const inspection = requireDirectory("inspect");
      const target = await store.read(async (tx) => {
        const state = await c.authenticate(tx, actor);
        await decide(tx, actor, state, "admin.user.uninvite", { subjectId });
        return tx.administration.user({
          tenantId,
          id: subjectId,
          adminGroupId,
          now: new Date(state.now),
        });
      });
      if (!target) throw new StoreError("not-found");
      // Group eligibility without the invitation, from the directory now.
      let groupConfirmed = false;
      try {
        const evidence = await inspection.inspect(target.objectId);
        groupConfirmed =
          evidence?.eligible === true &&
          evidence.objectId === target.objectId &&
          evidence.eligibilityBasis === undefined &&
          // A basic profile (delegated access) proves no group.
          evidence.profileOnly !== true;
      } catch {
        groupConfirmed = false;
      }
      return store.transaction(
        async (tx) => {
          const state = await c.authenticate(tx, actor);
          const locked = await lockTarget(tx, actor, state, subjectId, ifMatch);
          await decide(tx, actor, state, "admin.user.uninvite", { subjectId });
          const now = new Date(state.now);
          const { version } = await tx.administration.cancelInvitation({
            tenantId,
            id: subjectId,
            expectedVersion: locked.adminVersion,
            cancelledBy: actor.id,
          });
          let revokedSessions = 0,
            revokedApiKeys = 0;
          if (!groupConfirmed) {
            revokedApiKeys = await credentialRevocations.revokeAll(tx, {
              subjectId,
              now,
              reason: "eligibility-lost",
            });
            revokedSessions = await tx.sessions.revokeSubject({
              subjectId,
              now,
            });
            tx.outbox.enqueue({
              type: "access.revoked",
              resourceId: subjectId,
              requestId: audit.requestId,
            });
          }
          await tx.audit.append({
            ...audit,
            resourceId: subjectId,
            resourceVersion: version,
            details: { groupConfirmed, revokedSessions, revokedApiKeys },
          });
          return current(tx, state, subjectId);
        },
        { policyMutation: true },
      );
    },
    /** Lifts a suspension under If-Match; `conflict` when not suspended. */
    async unsuspend({ actor, subjectId, ifMatch, requestId }) {
      requireUuid(subjectId);
      validateIfMatch(ifMatch);
      const audit = commandAudit(
        actor,
        ADMIN_AUDIT_ACTIONS.unsuspend,
        requestId,
      );
      return store.transaction(
        async (tx) => {
          const state = await c.authenticate(tx, actor);
          const locked = await lockTarget(tx, actor, state, subjectId, ifMatch);
          await decide(tx, actor, state, "admin.user.unsuspend", {
            subjectId,
          });
          const version = await tx.administration.setSuspension({
            tenantId,
            id: subjectId,
            expectedVersion: locked.adminVersion,
            suspension: null,
          });
          await tx.audit.append({
            ...audit,
            resourceId: subjectId,
            resourceVersion: version,
            details: {},
          });
          return current(tx, state, subjectId);
        },
        { policyMutation: true },
      );
    },
    /**
     * Emails an invited colleague the fixed invitation from the acting
     * administrator's own mailbox (owner decision 2026-10-11; delegated
     * Microsoft Graph Mail.Send). The person must be active and hold an
     * active invitation (`conflict` otherwise), or be the administrator
     * themselves, as a test (owner request 2026-10-12); the address comes from the
     * directory, the subject and message are fixed (atlas-email.mjs) and
     * name the administrator and the configured public origin. At most one email per person per 10
     * minutes and 30 per administrator per hour (`capacity-exceeded`).
     * `consent-required` (403) when Microsoft has not allowed Atlas to send
     * for this administrator or holds no token for them here; `unavailable`
     * without a mail-capable directory (application access, development
     * sign-in), without an address or mailbox, or on an outage. Returns
     * `{value:InvitationEmailResult}`; audited `admin.user.invitation-email`
     * (no message, no address) once Graph accepted the email.
     */
    async sendInvitationEmail({ actor, subjectId, requestId, idempotencyKey }) {
      requireUuid(subjectId);
      const audit = commandAudit(
        actor,
        ADMIN_AUDIT_ACTIONS.invitationEmail,
        requestId,
      );
      // Sending is an effect: refused during directory-outage grace
      // (session-read-only) before anything leaves.
      const target = await store.read(async (tx) => {
        const state = await c.authenticate(tx, actor, { effect: "mutation" });
        await decide(tx, actor, state, "admin.user.invitation-email", {
          subjectId,
        });
        const now = new Date(state.now);
        const person = await tx.administration.user({
          tenantId,
          id: subjectId,
          adminGroupId,
          now,
        });
        const inviter = await tx.administration.user({
          tenantId,
          id: actor.id,
          adminGroupId,
          now,
        });
        if (!person || !inviter) throw new StoreError("not-found");
        return { objectId: person.objectId, inviterName: inviter.displayName };
      });
      // DG-504: an optional key, claimed after the check above and before
      // anything is sent (email-keys.mjs). Every refusal below that is
      // raised before an email could leave is `unsent`, so the key is free
      // again; an outcome Graph did not settle keeps the claim.
      const value = await emailKeys.keyed({
        actor,
        operation: "sendInvitationEmail",
        key: idempotencyKey,
        request: { subjectId },
        send: ({ keep }) => sendInvitation(keep),
      });
      return { value };
      async function sendInvitation(keep) {
        // DG-403 B2 (contract E1 criterion 3): with `ATLAS_MAIL=none` nothing
        // is sent, limited or audited; the answer is the address the person
        // signs in at, for the administrator to pass on (Copy invitation).
        if (mailOff(mailer) && invitationOrigin)
          return {
            value: validateAdministrationModel("InvitationEmailResult", {
              status: "not-sent",
              link: invitationOrigin,
            }),
            sent: false,
          };
        if (!canSendMail(mailer)) throw unsent(new StoreError("unavailable"));
        let message;
        try {
          message = invitationEmail({
            inviterName: target.inviterName,
            origin: invitationOrigin,
          });
        } catch (error) {
          throw unsent(new StoreError("unavailable", { cause: error }));
        }
        const release = emailLimit.reserve({
          administrator: actor.id,
          invitee: subjectId,
        });
        if (!release) throw unsent(new StoreError("capacity-exceeded"));
        let outcome;
        try {
          outcome = await sendThroughMail(mailer, {
            from: senderFor(mailer, actor.id),
            to: { objectId: target.objectId },
            message,
          });
        } catch (error) {
          if (error?.code === "consent-required") {
            release();
            throw unsent(error);
          }
          // Unknown whether it left: the reservation stays taken.
          throw new StoreError("unavailable", {
            cause: new StoreError("mail-uncertain", { cause: error }),
          });
        }
        if (outcome?.status !== "sent" || typeof outcome.address !== "string") {
          const status = MAIL_OUTCOMES.has(outcome?.status)
            ? outcome.status
            : "invalid";
          // Only an unsettled outcome may have left.
          const mark = status === "uncertain" ? (e) => e : unsent;
          if (status !== "uncertain") release();
          if (status === "unknown" || status === "ineligible")
            throw mark(new StoreError("conflict"));
          // The request-failed log names the outcome, never its content.
          throw mark(
            new StoreError("unavailable", {
              cause: new StoreError(`mail-${status}`),
            }),
          );
        }
        const value = validateAdministrationModel("InvitationEmailResult", {
          recipient: outcome.address,
        });
        await keep?.(value);
        // The audit write is gated like every write. If the administrator lost
        // access while Graph was sending, the gate refuses and the email goes
        // unaudited here (it stays in the sender's Sent Items).
        await store.transaction(async (tx) => {
          await c.authenticate(tx, actor);
          await tx.audit.append({
            ...audit,
            resourceId: subjectId,
            details: {},
          });
        });
        return { value, sent: true };
      }
    },
    /**
     * Forced sign-out without suspension: revokes every session and every
     * registered credential of the person (they may sign in again). Returns
     * `{value:{revokedSessions,revokedApiKeys}}`. Allowed for oneself.
     */
    async signOut({ actor, subjectId, requestId }) {
      requireUuid(subjectId);
      const audit = commandAudit(actor, ADMIN_AUDIT_ACTIONS.signOut, requestId);
      return store.transaction(
        async (tx) => {
          const state = await c.authenticate(tx, actor);
          await lockTarget(tx, actor, state, subjectId);
          await decide(tx, actor, state, "admin.session.revoke", { subjectId });
          return {
            value: validateAdministrationModel(
              "SignOutResult",
              await applySignOut(tx, state, { subjectId, audit }),
            ),
          };
        },
        { policyMutation: true },
      );
    },
    /**
     * DG-198 bulk suspension (owner decision 2026-10-24): suspends every
     * named person in one exclusive policy transaction, all or nothing, with
     * the single-person rules (never oneself, only an active person, each
     * under their own administration ETag). People are locked in subject-ID
     * order, every ETag is checked, then every rule is decided before
     * anything is written; the first refusal (404 unknown, 412 stale ETag,
     * 409 a refused rule) rolls everything back. Each person gets the same
     * writes and audit row (`admin.user.suspend`) as `suspend`, all under one
     * request ID. Returns `{value:BulkSuspensionResult}` in request order.
     */
    async bulkSuspend({ actor, input, requestId }) {
      const { reason, people } = bulkSuspension(input);
      const audit = commandAudit(actor, ADMIN_AUDIT_ACTIONS.suspend, requestId);
      const etags = new Map(people.map((p) => [p.subjectId, p.etag]));
      return store.transaction(
        async (tx) => {
          const state = await c.authenticate(tx, actor);
          await requireAdministrator(tx, actor, state);
          const locked = new Map();
          for (const subjectId of lockOrder(etags.keys()))
            locked.set(
              subjectId,
              await lockTarget(
                tx,
                actor,
                state,
                subjectId,
                etags.get(subjectId),
              ),
            );
          for (const { subjectId } of people)
            await decide(tx, actor, state, "admin.user.suspend", { subjectId });
          const items = [];
          for (const { subjectId } of people) {
            await applySuspension(tx, actor, state, {
              subjectId,
              locked: locked.get(subjectId),
              reason,
              audit,
            });
            const { value, etag } = await current(tx, state, subjectId);
            items.push({ user: value, etag });
          }
          return {
            value: validateAdministrationModel("BulkSuspensionResult", {
              items,
            }),
          };
        },
        { policyMutation: true },
      );
    },
    /**
     * DG-198 bulk forced sign-out: `signOut` for every named person in one
     * exclusive policy transaction, all or nothing (404 for an unknown
     * person). No ETags and oneself allowed, as on the single-person route.
     * One `admin.user.sign-out` audit row per person under one request ID.
     * Returns `{value:BulkSignOutResult}` in request order.
     */
    async bulkSignOut({ actor, input, requestId }) {
      const people = bulkSignOut(input);
      const audit = commandAudit(actor, ADMIN_AUDIT_ACTIONS.signOut, requestId);
      return store.transaction(
        async (tx) => {
          const state = await c.authenticate(tx, actor);
          await requireAdministrator(tx, actor, state);
          for (const subjectId of lockOrder(people))
            await lockTarget(tx, actor, state, subjectId);
          for (const subjectId of people)
            await decide(tx, actor, state, "admin.session.revoke", {
              subjectId,
            });
          const items = [];
          for (const subjectId of people)
            items.push({
              subjectId,
              ...(await applySignOut(tx, state, { subjectId, audit })),
            });
          return {
            value: validateAdministrationModel("BulkSignOutResult", { items }),
          };
        },
        { policyMutation: true },
      );
    },
    /**
     * Grants (`{granted:true}`) or removes (`{granted:false}`) the Atlas
     * administrator grant under If-Match. Group-based status is never
     * changed. A grant that already exists, or a removal of a grant that does
     * not exist, changes nothing: same version and ETag, no audit row.
     */
    async setAdministrator({ actor, subjectId, input, ifMatch, requestId }) {
      requireUuid(subjectId);
      const granted = roleRequest(input);
      validateIfMatch(ifMatch);
      const audit = commandAudit(
        actor,
        granted ? ADMIN_AUDIT_ACTIONS.grant : ADMIN_AUDIT_ACTIONS.revoke,
        requestId,
      );
      return store.transaction(
        async (tx) => {
          const state = await c.authenticate(tx, actor);
          const locked = await lockTarget(tx, actor, state, subjectId, ifMatch);
          await decide(tx, actor, state, "admin.role.manage", {
            subjectId,
            operation: { granted },
            countAdministrators: !granted,
          });
          if (granted !== locked.atlasAdministrator) {
            const change = granted
              ? await tx.administration.grant({
                  tenantId,
                  id: subjectId,
                  expectedVersion: locked.adminVersion,
                  grantedBy: actor.id,
                  via: "administrator",
                })
              : await tx.administration.revoke({
                  tenantId,
                  id: subjectId,
                  expectedVersion: locked.adminVersion,
                  revokedBy: actor.id,
                  via: "administrator",
                });
            await tx.audit.append({
              ...audit,
              resourceId: subjectId,
              resourceVersion: change.version,
              details: { grantId: change.grantId, authority: "administrator" },
            });
          }
          return current(tx, state, subjectId);
        },
        { policyMutation: true },
      );
    },
    /**
     * Operator bootstrap (scripts/admin-managed.mjs) for when no
     * administrator exists yet. Authority is the operator's database
     * credential; the operator's own signed-in session attributes the audit.
     * `plan` writes nothing; `apply` recomputes the plan under a row lock and
     * writes only when its digest equals `expectedPlanDigest`.
     */
    operator: Object.freeze({
      async plan({ actor, ...request }) {
        const checked = operatorRequest(request);
        return store.read(async (tx) => {
          const state = await c.authenticate(tx, actor);
          return operatorPlan(tx, state, actor, checked);
        });
      },
      async apply({ actor, expectedPlanDigest, requestId, ...request }) {
        const checked = operatorRequest(request);
        if (
          typeof expectedPlanDigest !== "string" ||
          !/^sha256:[a-f0-9]{64}$/.test(expectedPlanDigest)
        )
          throw new StoreError("invalid-input");
        const audit = commandAudit(
          actor,
          checked.granted
            ? OPERATOR_AUDIT_ACTIONS.grant
            : OPERATOR_AUDIT_ACTIONS.revoke,
          requestId,
        );
        return store.transaction(
          async (tx) => {
            const state = await c.authenticate(tx, actor);
            const first = await operatorPlan(tx, state, actor, checked);
            const locked = await tx.administration.lock({
              tenantId,
              id: first.plan.target.subjectId,
            });
            if (!locked) throw new StoreError("not-found");
            await c.refresh(tx, actor, state);
            const { plan, planDigest } = await operatorPlan(
              tx,
              state,
              actor,
              checked,
            );
            if (planDigest !== expectedPlanDigest)
              throw new StoreError("precondition-failed");
            if (plan.effect === "none")
              return { plan, planDigest, applied: false };
            const input = {
              tenantId,
              id: plan.target.subjectId,
              expectedVersion: locked.adminVersion,
              via: "operator",
            };
            const change =
              plan.effect === "grant"
                ? await tx.administration.grant({
                    ...input,
                    grantedBy: actor.id,
                  })
                : await tx.administration.revoke({
                    ...input,
                    revokedBy: actor.id,
                  });
            await tx.audit.append({
              ...audit,
              resourceId: plan.target.subjectId,
              resourceVersion: change.version,
              details: {
                grantId: change.grantId,
                authority: "operator",
                reason: checked.reason,
                ticketReference: checked.ticketReference,
                planDigest,
              },
            });
            return { plan, planDigest, applied: true };
          },
          { policyMutation: true },
        );
      },
    }),
  });
}
