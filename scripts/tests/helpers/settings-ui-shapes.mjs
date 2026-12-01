/**
 * JSON Schemas of the API shapes agreed for this batch (2026-10-04): the administrator routes
 * (`/api/v1/admin/*`, since in schema/managed-api.v1.json; bounds kept equal to it) and the
 * personal API keys (`/api/v1/me/api-keys`, not in the contract yet). Written from the agreed
 * text, so the UI's strict
 * guards are checked against an independent statement of the contract: every fixture below is
 * validated with ajv first, and the guards must accept exactly what these schemas accept.
 * `RecoveryRequest`/`Recovery` come from the real contract (`managedValidator`).
 */
import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import { uuid } from "./managed-ui-fixtures.mjs";

const dateTime = { type: "string", format: "date-time", maxLength: 64 };
const nullableDateTime = { anyOf: [dateTime, { type: "null" }] };
const id = { type: "string", format: "uuid", maxLength: 36 };
const count = { type: "integer", minimum: 0 };
const cursor = {
  anyOf: [{ type: "string", minLength: 1, maxLength: 4096 }, { type: "null" }],
};
const etag = {
  type: "string",
  minLength: 3,
  maxLength: 256,
  pattern: '^"[A-Za-z0-9_-]+"$',
};
/**
 * One line of text with at least one non-space character: no C0 control (tab and line breaks
 * included), no DEL and no C1 control. The proposed `SuspensionRequest.reason` pattern of the
 * administration slice (one line, no control characters).
 */
export const ONE_LINE =
  "^[^\\u0000-\\u001f\\u007f-\\u009f]*[^\\s\\u0000-\\u001f\\u007f-\\u009f][^\\u0000-\\u001f\\u007f-\\u009f]*$";

const defs = {
  AdminUser: {
    type: "object",
    additionalProperties: false,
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
    properties: {
      id,
      displayName: { type: "string", minLength: 1, maxLength: 256 },
      status: { enum: ["active", "suspended"] },
      eligibility: { enum: ["eligible", "ineligible", "unknown"] },
      email: {
        oneOf: [
          { type: "null" },
          { type: "string", minLength: 3, maxLength: 254 },
        ],
      },
      lastSignInAt: nullableDateTime,
      administrator: {
        type: "object",
        additionalProperties: false,
        required: ["group", "atlas"],
        properties: { group: { type: "boolean" }, atlas: { type: "boolean" } },
      },
      activeSessions: count,
      activeApiKeys: count,
      suspendedAt: nullableDateTime,
      invitation: {
        oneOf: [
          { type: "null" },
          {
            type: "object",
            additionalProperties: false,
            required: ["invitedAt", "invitedBy"],
            properties: {
              invitedAt: { type: "string", format: "date-time" },
              invitedBy: {
                type: "object",
                additionalProperties: false,
                required: ["id", "displayName"],
                properties: {
                  id,
                  displayName: { type: "string", minLength: 1, maxLength: 256 },
                },
              },
            },
          },
        ],
      },
      version: { type: "string", minLength: 1, maxLength: 128 },
    },
  },
  AdminDirectory: {
    type: "object",
    additionalProperties: false,
    required: ["items"],
    properties: {
      items: {
        type: "array",
        maxItems: 25,
        items: {
          type: "object",
          additionalProperties: false,
          required: [
            "type",
            "tenantId",
            "objectId",
            "displayName",
            "mail",
            "subjectId",
            "access",
          ],
          properties: {
            type: { const: "user" },
            tenantId: id,
            objectId: id,
            displayName: { type: "string", minLength: 1, maxLength: 256 },
            mail: { type: ["string", "null"], minLength: 1, maxLength: 320 },
            subjectId: { oneOf: [{ type: "null" }, id] },
            access: { enum: ["invited", "group", "none"] },
          },
        },
      },
    },
  },
  AdminUserPage: {
    type: "object",
    additionalProperties: false,
    required: ["items", "nextCursor"],
    properties: {
      items: {
        type: "array",
        maxItems: 100,
        items: { $ref: "#/$defs/AdminUser" },
      },
      nextCursor: cursor,
    },
  },
  SignOutResult: {
    type: "object",
    additionalProperties: false,
    required: ["revokedSessions", "revokedApiKeys"],
    properties: { revokedSessions: count, revokedApiKeys: count },
  },
  OrphanedFolder: {
    type: "object",
    additionalProperties: false,
    required: ["id", "name", "formerOwners", "etag"],
    properties: {
      id,
      name: { type: "string", minLength: 1, maxLength: 4096 },
      formerOwners: {
        type: "array",
        // schema/managed-api.v1.json OrphanedFolder.formerOwners maxItems.
        maxItems: 1000,
        items: {
          type: "object",
          additionalProperties: false,
          required: ["displayName"],
          properties: {
            displayName: { type: "string", minLength: 1, maxLength: 256 },
          },
        },
      },
      etag,
    },
  },
  OrphanedFolderPage: {
    type: "object",
    additionalProperties: false,
    required: ["items", "nextCursor"],
    properties: {
      items: {
        type: "array",
        maxItems: 100,
        items: { $ref: "#/$defs/OrphanedFolder" },
      },
      nextCursor: cursor,
    },
  },
  SuspensionRequest: {
    type: "object",
    additionalProperties: false,
    required: ["reason"],
    properties: {
      reason: {
        type: "string",
        minLength: 1,
        maxLength: 500,
        pattern: ONE_LINE,
      },
    },
  },
  AdministratorRequest: {
    type: "object",
    additionalProperties: false,
    required: ["granted"],
    properties: { granted: { type: "boolean" } },
  },
  ApiKey: {
    type: "object",
    additionalProperties: false,
    required: [
      "id",
      "name",
      "prefix",
      "createdAt",
      "expiresAt",
      "lastUsedAt",
      "status",
    ],
    properties: {
      id,
      name: { type: "string", minLength: 1, maxLength: 64 },
      // "the first 12 characters of the secret, e.g. atlas_k1a2b3"
      prefix: { type: "string", pattern: "^[\\x21-\\x7e]{12}$" },
      createdAt: dateTime,
      expiresAt: nullableDateTime,
      lastUsedAt: nullableDateTime,
      status: { enum: ["active", "expired"] },
    },
  },
  ApiKeyList: {
    type: "object",
    additionalProperties: false,
    required: ["items", "limit"],
    properties: {
      items: {
        type: "array",
        maxItems: 100,
        items: { $ref: "#/$defs/ApiKey" },
      },
      limit: { type: "integer", minimum: 1, maximum: 100 },
    },
  },
  CreatedApiKey: {
    type: "object",
    additionalProperties: false,
    required: ["key", "secret"],
    properties: {
      key: { $ref: "#/$defs/ApiKey" },
      secret: {
        type: "string",
        minLength: 12,
        maxLength: 4096,
        pattern: "^[\\x21-\\x7e]+$",
      },
    },
  },
  CreateApiKeyRequest: {
    type: "object",
    additionalProperties: false,
    required: ["name", "validity"],
    properties: {
      name: { type: "string", minLength: 1, maxLength: 64 },
      validity: { enum: ["7d", "30d", "90d", "180d", "1y", "never"] },
    },
  },
};

const ajv = new Ajv2020({ strict: true });
addFormats(ajv);
ajv.addSchema({ $id: "urn:atlas:settings-shapes", $defs: defs });
const compiled = new Map();

/** An ajv validator for one agreed shape. */
export function shapeValidator(name) {
  if (!(name in defs)) throw new Error(`no agreed shape ${name}`);
  if (!compiled.has(name))
    compiled.set(
      name,
      ajv.compile({ $ref: `urn:atlas:settings-shapes#/$defs/${name}` }),
    );
  return compiled.get(name);
}

export const SHAPE_NAMES = Object.keys(defs);

export function adminUser(overrides = {}) {
  return {
    id: uuid(),
    displayName: "Priya Raman",
    status: "active",
    eligibility: "eligible",
    email: null,
    lastSignInAt: "2026-10-03T08:15:00Z",
    administrator: { group: false, atlas: false },
    activeSessions: 1,
    activeApiKeys: 0,
    suspendedAt: null,
    invitation: null,
    version: "7",
    ...overrides,
  };
}

export function orphanedFolder(overrides = {}) {
  return {
    id: uuid(),
    name: "Payments platform",
    formerOwners: [{ displayName: "Jonas Berg" }],
    etag: '"folder-12"',
    ...overrides,
  };
}

export function apiKey(overrides = {}) {
  return {
    id: uuid(),
    name: "Claude Code on my laptop",
    prefix: "atlas_k1a2b3",
    createdAt: "2026-10-01T09:00:00Z",
    expiresAt: "2026-10-31T09:00:00Z",
    lastUsedAt: null,
    status: "active",
    ...overrides,
  };
}

/** A secret whose first 12 characters are the key's prefix. */
export const SECRET = "atlas_k1a2b3c4d5e6f7g8h9i0j1k2l3m4n5o6p7";

export function recovery(overrides = {}) {
  return {
    id: uuid(),
    resourceId: uuid(),
    actorId: uuid(),
    newOwnerId: uuid(),
    reason: "Owner left the company",
    ticketReference: "HR-4711",
    createdAt: "2026-10-04T10:00:00Z",
    ...overrides,
  };
}
