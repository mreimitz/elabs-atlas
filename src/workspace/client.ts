/**
 * The session client: `GET /api/session`, sign-out, and `WorkspaceApiError`, which carries the
 * HTTP status and the server's `{ error, code }` of every failure. React-free.
 *
 * DG-113 slice 7b removed local mode's workspace routes (`/api/workspace/*`) from this file.
 */

const SESSION_URL = "/api/session";

/** Every action `components.schemas.Capabilities` in schema/managed-api.v1.json may list. */
export const MANAGED_CAPABILITIES = [
  "session.read",
  "folder.list",
  "folder.read",
  "folder.create",
  "folder.manage",
  "resource.move",
  "document.read",
  "document.create",
  "document.write",
  "document.delete",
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
  "health.public",
  "version.public",
  "document.owner.manage",
  "document.deleted.read",
  "document.restore",
] as const;

export type ManagedCapabilityName = (typeof MANAGED_CAPABILITIES)[number];

/** `components.schemas.Capability.reason` in schema/managed-api.v1.json. */
export const MANAGED_CAPABILITY_REASONS = [
  "allowed",
  "forbidden",
  "unavailable",
  "not-found",
  "authentication-required",
  "gate-closed",
  "stale-base",
  "review-metadata-unavailable",
] as const;

export type ManagedCapabilityReason =
  (typeof MANAGED_CAPABILITY_REASONS)[number];

export interface ManagedCapability {
  allowed: boolean;
  reason: ManagedCapabilityReason;
}

/** `components.schemas.Session.deploymentRole` in schema/managed-api.v1.json. */
export const MANAGED_DEPLOYMENT_ROLES = [
  "employee",
  "platform-administrator",
] as const;

export type ManagedDeploymentRole = (typeof MANAGED_DEPLOYMENT_ROLES)[number];

/** GET /api/session from the managed server: `components.schemas.Session` (version 2). */
export interface ManagedSession {
  version: 2;
  mode: "managed";
  subject: { id: string; tenantId: string; displayName: string };
  userAuthorizationEnforced: true;
  deploymentRole: ManagedDeploymentRole;
  /** Only the actions the server listed; an absent action is not granted. */
  capabilities: Partial<Record<ManagedCapabilityName, ManagedCapability>>;
}

/** The session `parseSession` accepts: only the managed server's version 2 (DG-113). */
export type AtlasSession = ManagedSession;

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** True when `value` has exactly the listed keys (the schema forbids extras). */
function exactKeys(value: Record<string, unknown>, keys: readonly string[]) {
  const own = Object.keys(value);
  return own.length === keys.length && keys.every((key) => key in value);
}

function sessionInvalid() {
  return new WorkspaceApiError(
    503,
    "The session service returned an invalid response.",
    "session-invalid",
  );
}

/**
 * DG-113 (owner decision 2026-11-24): the file-based local mode's dev server answers a
 * version 1 session. Atlas no longer runs it; the gate shows the sign-in screen with a
 * notice instead of opening the app.
 */
const LOCAL_MODE_REMOVED = "local-mode-removed";

function localModeRemoved() {
  return new WorkspaceApiError(
    410,
    "This server runs the removed file-based local mode.",
    LOCAL_MODE_REMOVED,
  );
}

/** True for a version 1 session, which `parseSession` refuses (DG-113). */
export function isLocalModeRemoved(error: unknown): boolean {
  return (
    error instanceof WorkspaceApiError && error.code === LOCAL_MODE_REMOVED
  );
}

/** The managed schema's string bound for every Session string. */
const MAX_STRING = 4096;
// ajv-formats `uuid`, which the server's projection validator uses.
const UUID = /^(?:urn:uuid:)?[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

function boundedString(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length >= 1 &&
    // JSON Schema counts code points, not UTF-16 units.
    [...value].length <= MAX_STRING
  );
}

function includes<T extends string>(list: readonly T[], value: unknown) {
  return typeof value === "string" && (list as readonly string[]).includes(value);
}

/**
 * Strictly validate a version 2 (managed server) body against
 * `components.schemas.Session` in schema/managed-api.v1.json: exact keys, enums,
 * UUID identities and capability entries. The capability map may list any subset of
 * the schema's actions, but nothing else.
 */
function parseManagedSession(value: Record<string, unknown>): ManagedSession {
  const invalid = sessionInvalid;
  if (
    !exactKeys(value, [
      "version",
      "mode",
      "subject",
      "userAuthorizationEnforced",
      "deploymentRole",
      "capabilities",
    ]) ||
    value.version !== 2 ||
    value.mode !== "managed" ||
    value.userAuthorizationEnforced !== true ||
    !includes(MANAGED_DEPLOYMENT_ROLES, value.deploymentRole)
  )
    throw invalid();
  const subject = value.subject;
  if (
    !record(subject) ||
    !exactKeys(subject, ["id", "tenantId", "displayName"]) ||
    !boundedString(subject.id) ||
    !UUID.test(subject.id) ||
    !boundedString(subject.tenantId) ||
    !UUID.test(subject.tenantId) ||
    !boundedString(subject.displayName)
  )
    throw invalid();
  const capabilities = value.capabilities;
  if (!record(capabilities)) throw invalid();
  for (const [name, capability] of Object.entries(capabilities)) {
    if (
      !includes(MANAGED_CAPABILITIES, name) ||
      !record(capability) ||
      !exactKeys(capability, ["allowed", "reason"]) ||
      typeof capability.allowed !== "boolean" ||
      !includes(MANAGED_CAPABILITY_REASONS, capability.reason)
    )
      throw invalid();
  }
  return value as unknown as ManagedSession;
}

/**
 * Strictly validate a GET /api/session body: the managed server's version 2
 * (`components.schemas.Session` in schema/managed-api.v1.json). A version 1 body, the
 * removed local mode's (schema/session.v1.schema.json), throws `local-mode-removed`
 * (DG-113); any other deviation throws `session-invalid`, and callers must then show an
 * honest "could not be loaded" state, never a guessed or signed-in user.
 */
export function parseSession(value: unknown): AtlasSession {
  if (!record(value)) throw sessionInvalid();
  if (value.version === 1) throw localModeRemoved();
  if (value.version === 2) return parseManagedSession(value);
  throw sessionInvalid();
}

/** True for the managed server's anonymous answer: 401 with code `authentication-required`. */
export function isAuthenticationRequired(error: unknown): boolean {
  return (
    error instanceof WorkspaceApiError &&
    error.status === 401 &&
    error.code === "authentication-required"
  );
}

// server/managed/routes/auth.mjs: one optional `returnPath`, printable ASCII, at most 1024.
const RETURN_PATH = /^\/(?!\/)[\x21-\x5b\x5d-\x7e]{0,1023}$/;

/**
 * `/api/auth/login` with the current same-origin path (path, query and hash route) as the
 * return target. Anything the server would refuse falls back to `/`, so sign-in never 400s.
 * `consent: "mail"` (owner decision 2026-10-11) is the consent sign-in before an administrator's
 * first invitation email: Microsoft asks once to allow Atlas to send email for them.
 */
export function loginUrl(
  location: { pathname: string; search: string; hash: string } = window.location,
  { consent }: { consent?: "mail" } = {},
): string {
  const path = `${location.pathname}${location.search}${location.hash}`;
  const target = RETURN_PATH.test(path) ? path : "/";
  return `/api/auth/login?returnPath=${encodeURIComponent(target)}${consent === "mail" ? "&consent=mail" : ""}`;
}

/** Fetch effective mode and capabilities; never infer organization access from the local stub. */
export async function getSession(signal?: AbortSignal): Promise<AtlasSession> {
  const response = await check(
    await fetch(SESSION_URL, {
      cache: "no-store",
      credentials: "same-origin",
      signal,
    }),
  );
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    throw new WorkspaceApiError(
      503,
      "The session service returned an invalid response.",
      "session-invalid",
    );
  }
  return parseSession(body);
}

/**
 * End a managed session: fetch the in-memory CSRF token, then POST the logout with it
 * in `X-CSRF-Token`. The browser adds the exact `Origin`; no body is sent and the token
 * is never stored. Only call this when the session reported `mode: "managed"`.
 */
export async function signOut(signal?: AbortSignal): Promise<void> {
  const csrf = await check(
    await fetch("/api/auth/csrf", {
      cache: "no-store",
      credentials: "same-origin",
      signal,
    }),
  );
  const body: unknown = await csrf.json().catch(() => null);
  if (
    !record(body) ||
    typeof body.token !== "string" ||
    !body.token ||
    !exactKeys(body, ["token"])
  ) {
    throw new WorkspaceApiError(
      503,
      "The sign-out service returned an invalid response.",
      "csrf-invalid",
    );
  }
  await check(
    await fetch("/api/auth/logout", {
      method: "POST",
      cache: "no-store",
      credentials: "same-origin",
      headers: { "X-CSRF-Token": body.token },
      signal,
    }),
  );
}

export class WorkspaceApiError extends Error {
  readonly status: number;
  readonly code: string | undefined;
  constructor(status: number, message: string, code?: string) {
    super(message);
    this.name = "WorkspaceApiError";
    this.status = status;
    this.code = code;
  }
}

async function check(response: Response): Promise<Response> {
  if (response.ok) return response;
  let message = `${response.status} ${response.statusText}`;
  let code: string | undefined;
  try {
    const body = (await response.json()) as { error?: string; code?: string };
    if (body.error) message = body.error;
    code = body.code;
  } catch {
    // Not JSON (the dev server is gone, a proxy answered): keep the status line.
  }
  throw new WorkspaceApiError(response.status, message, code);
}
