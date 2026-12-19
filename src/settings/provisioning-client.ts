/**
 * DG-400 S4: the client of Settings → Administration → Provisioning, where a platform
 * administrator manages the SCIM provisioning tokens the organization's identity provider
 * presents (`/api/v1/admin/provisioning-tokens`, `schema/managed-api.v1.json`:
 * ProvisioningTokenList, CreateProvisioningTokenRequest, CreatedProvisioningToken). Anyone
 * else, and every deployment without enterprise single sign-on, gets 404 from every route.
 *
 * - `list()`: the active tokens, newest first, never a secret.
 * - `create({name, expiresInDays})`: the new token and its secret. The secret is in this answer
 *   only; the client hands it to the caller and keeps no copy.
 * - `revoke(id)`: 204. An unknown or already revoked token is 404, which is gone either way.
 *
 * Writes carry the CSRF token (fetched once, refreshed once on `csrf-invalid`); the browser
 * adds the exact `Origin`. The `{error, code, requestId}` envelope becomes a `ManagedApiError`.
 */
import { ManagedApiError } from "../managed/client";
import { parseCsrfToken, parseErrorBody } from "../managed/guards";

const ROOT = "/api/v1/admin/provisioning-tokens";

/**
 * The token rules the server enforces (`server/managed/provisioning-tokens.mjs`:
 * `PROVISIONING_TOKEN_LIMIT`, `PROVISIONING_TOKEN_DAYS`; lead recommendation, pending the
 * owner). The screen's text reads them from here only, so an owner change touches this one
 * place and the server's constants; `scripts/tests/provisioning-ui.test.mjs` keeps the two
 * equal.
 */
export const PROVISIONING_TOKEN_RULES = Object.freeze({
  /** Active tokens at once. */
  limit: 5,
  /** Validity in days. */
  days: Object.freeze({ min: 1, default: 365, max: 730 }),
});

/**
 * Where the identity provider sends its SCIM requests, after this Atlas's address (the
 * server's `SCIM_BASE_PATH` in `server/managed/identity-port/scim.mjs`).
 */
export const SCIM_BASE_PATH = "/api/identity/better-auth/scim/v2";

/** The address to enter in the identity provider. */
export function scimBaseAddress(origin: string): string {
  return `${origin.replace(/\/+$/, "")}${SCIM_BASE_PATH}`;
}

/** One active token (ProvisioningToken), without its secret. */
export interface ProvisioningToken {
  readonly id: string;
  readonly name: string;
  /** The secret's first 17 characters, to recognise it in the identity provider. */
  readonly prefix: string;
  readonly createdAt: string;
  readonly createdBy: string;
  readonly expiresAt: string;
  /** Null: never used. */
  readonly lastUsedAt: string | null;
}

/** The answer of a create: the only time the secret is shown. */
export interface CreatedProvisioningToken {
  readonly token: ProvisioningToken;
  readonly secret: string;
}

export interface CreateProvisioningTokenInput {
  readonly name: string;
  readonly expiresInDays: number;
}

/** The seam the tab calls; the preview and the tests pass their own. */
export interface ProvisioningClient {
  list(signal?: AbortSignal): Promise<ProvisioningToken[]>;
  create(
    input: CreateProvisioningTokenInput,
  ): Promise<CreatedProvisioningToken>;
  revoke(id: string): Promise<void>;
}

function invalid(): never {
  throw new ManagedApiError(
    502,
    "invalid-response",
    "Atlas returned an unexpected provisioning token response.",
  );
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === "object" && !Array.isArray(value);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PREFIX = /^atlas-scim-[A-Za-z0-9_-]{6}$/;
const SECRET = /^atlas-scim-[A-Za-z0-9_-]{43}$/;

const isTime = (value: unknown): value is string =>
  typeof value === "string" && !Number.isNaN(Date.parse(value));

export function parseProvisioningToken(value: unknown): ProvisioningToken {
  if (
    !isRecord(value) ||
    typeof value.id !== "string" ||
    !UUID.test(value.id) ||
    typeof value.name !== "string" ||
    value.name.trim() === "" ||
    typeof value.prefix !== "string" ||
    !PREFIX.test(value.prefix) ||
    !isTime(value.createdAt) ||
    typeof value.createdBy !== "string" ||
    !isTime(value.expiresAt) ||
    !(value.lastUsedAt === null || isTime(value.lastUsedAt))
  )
    return invalid();
  return {
    id: value.id,
    name: value.name,
    prefix: value.prefix,
    createdAt: value.createdAt,
    createdBy: value.createdBy,
    expiresAt: value.expiresAt,
    lastUsedAt: value.lastUsedAt,
  };
}

function parseList(value: unknown): ProvisioningToken[] {
  if (!isRecord(value) || !Array.isArray(value.items)) return invalid();
  return value.items.map(parseProvisioningToken);
}

function parseCreated(value: unknown): CreatedProvisioningToken {
  if (
    !isRecord(value) ||
    typeof value.secret !== "string" ||
    !SECRET.test(value.secret)
  )
    return invalid();
  const token = parseProvisioningToken(value.token);
  if (!value.secret.startsWith(token.prefix)) return invalid();
  return { token, secret: value.secret };
}

export function createProvisioningClient(
  fetcher: typeof fetch = (...args) => fetch(...args),
): ProvisioningClient {
  let csrf: string | null = null;

  async function send(path: string, init?: RequestInit): Promise<unknown> {
    let response: Response;
    try {
      response = await fetcher(path, {
        ...init,
        credentials: "same-origin",
        cache: "no-store",
        redirect: "error",
      });
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError")
        throw error;
      throw new ManagedApiError(
        0,
        "network",
        "Atlas could not reach the server.",
      );
    }
    if (response.status === 204) return null;
    const body: unknown = await response.json().catch(() => null);
    if (!response.ok) {
      const error = parseErrorBody(body);
      throw new ManagedApiError(
        response.status,
        error?.code ?? "service-unavailable",
        error?.error ?? "Atlas could not complete this request.",
        error?.requestId ?? null,
      );
    }
    return body;
  }

  /** A write with the CSRF token, retried once with a fresh token on `csrf-invalid`. */
  async function command(
    path: string,
    method: "POST" | "DELETE",
    body?: unknown,
  ): Promise<unknown> {
    const attempt = async () => {
      csrf ??= parseCsrfToken(await send("/api/auth/csrf"));
      return send(path, {
        method,
        headers: {
          Accept: "application/json",
          "X-CSRF-Token": csrf,
          ...(body === undefined ? {} : { "Content-Type": "application/json" }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
    };
    try {
      return await attempt();
    } catch (error) {
      if (error instanceof ManagedApiError && error.code === "csrf-invalid") {
        csrf = null;
        return attempt();
      }
      throw error;
    }
  }

  return {
    list: async (signal) => parseList(await send(ROOT, { signal })),
    create: async ({ name, expiresInDays }) =>
      parseCreated(await command(ROOT, "POST", { name, expiresInDays })),
    async revoke(id) {
      try {
        await command(`${ROOT}/${encodeURIComponent(id)}`, "DELETE");
      } catch (error) {
        // Unknown or already revoked: gone either way.
        if (!(error instanceof ManagedApiError && error.status === 404))
          throw error;
      }
    },
  };
}

let shared: ProvisioningClient | null = null;
/** The browser's client, made on first use. */
export function provisioningClient(): ProvisioningClient {
  return (shared ??= createProvisioningClient());
}
