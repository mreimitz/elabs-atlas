/**
 * Strict guards for the personal API key endpoints (DG-82, agreed 2026-10-04; the key server
 * arrives in a later wave, so these shapes are not yet in schema/managed-api.v1.json):
 *
 * - `GET /api/v1/me/api-keys` → `{items: ApiKey[], limit}`
 * - `POST /api/v1/me/api-keys` → 201 `{key: ApiKey, secret}` (the secret is shown exactly once)
 * - `DELETE /api/v1/me/api-keys/{keyId}` → 204
 *
 * Exact keys, types, enums and bounds, like every other managed body: a deviating body is
 * refused as a whole. `scripts/tests/managed-api-keys-ui.test.mjs` checks these against JSON
 * Schemas of the agreed shapes.
 */
import {
  array,
  dateTime,
  integer,
  nullable,
  oneOf,
  shape,
  string,
  uuid,
} from "../guards";

export const API_KEY_STATUSES = ["active", "expired"] as const;
export type ApiKeyStatus = (typeof API_KEY_STATUSES)[number];

/** The validity choices `POST /api/v1/me/api-keys` accepts, shortest first. */
export const API_KEY_VALIDITIES = [
  "7d",
  "30d",
  "90d",
  "180d",
  "1y",
  "never",
] as const;
export type ApiKeyValidity = (typeof API_KEY_VALIDITIES)[number];

export const API_KEY_NAME_MAX = 64;
/** The visible start of a secret (`atlas_k1a2b3`): exactly 12 printable ASCII characters. */
const PREFIX = /^[\x21-\x7e]{12}$/;
/** A secret is one token of printable ASCII: no spaces, controls or line breaks. */
const SECRET = /^[\x21-\x7e]+$/;

export interface ApiKey {
  id: string;
  name: string;
  prefix: string;
  createdAt: string;
  expiresAt: string | null;
  lastUsedAt: string | null;
  status: ApiKeyStatus;
}

export interface ApiKeyList {
  items: ApiKey[];
  /** The most active keys one person may hold (5). */
  limit: number;
}

export interface CreatedApiKey {
  key: ApiKey;
  /** Shown once, held in component state only, never stored or logged. */
  secret: string;
}

export function parseApiKey(value: unknown, where = "ApiKey"): ApiKey {
  const v = shape(value, where, [
    "id",
    "name",
    "prefix",
    "createdAt",
    "expiresAt",
    "lastUsedAt",
    "status",
  ]);
  return {
    id: uuid(v.id, `${where}.id`, 36),
    name: string(v.name, `${where}.name`, { min: 1, max: API_KEY_NAME_MAX }),
    prefix: string(v.prefix, `${where}.prefix`, { pattern: PREFIX }),
    createdAt: dateTime(v.createdAt, `${where}.createdAt`, 64),
    expiresAt: nullable(v.expiresAt, `${where}.expiresAt`, (t, w) =>
      dateTime(t, w, 64),
    ),
    lastUsedAt: nullable(v.lastUsedAt, `${where}.lastUsedAt`, (t, w) =>
      dateTime(t, w, 64),
    ),
    status: oneOf(v.status, `${where}.status`, API_KEY_STATUSES),
  };
}

export function parseApiKeyList(
  value: unknown,
  where = "ApiKeyList",
): ApiKeyList {
  const v = shape(value, where, ["items", "limit"]);
  return {
    items: array(v.items, `${where}.items`, 100, parseApiKey),
    limit: integer(v.limit, `${where}.limit`, 1, 100),
  };
}

export function parseCreatedApiKey(
  value: unknown,
  where = "CreatedApiKey",
): CreatedApiKey {
  const v = shape(value, where, ["key", "secret"]);
  return {
    key: parseApiKey(v.key, `${where}.key`),
    secret: string(v.secret, `${where}.secret`, {
      min: 12,
      max: 4096,
      pattern: SECRET,
    }),
  };
}
