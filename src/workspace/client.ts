/**
 * DG-21 — the typed client for the workspace service (`server/workspace-plugin.mjs`). One
 * function per route; every failure is a `WorkspaceApiError` carrying the HTTP status and the
 * server's `{ error, code }`. React-free.
 */

const BASE = "/api/workspace";
const SESSION_URL = "/api/session";

/** The SSE stream of file changes (`state/workspace-events.ts`, DG-219). */
export { WORKSPACE_EVENTS_URL } from "../state/workspace-events";

export type WorkspaceFileKind = "diagram" | "component";

export interface WorkspaceFile {
  componentState?: "draft" | "published";
  hasPublished?: boolean;
  catalogRef?: string;
  /** Workspace-relative, `/`-separated: `examples/lakehouse-aws.yaml`. */
  path: string;
  /** The YAML `title:`, or `null` when the file has none. */
  title: string | null;
  /** `component` for everything under `components/` (plan V1). */
  kind: WorkspaceFileKind;
  /** Milliseconds since the epoch (`fs.Stats.mtimeMs`). */
  mtime: number;
  size: number;
  /** A `<name>.thumb.png` sits beside it (`thumbPathOf`, `fileUrl`). */
  hasThumb: boolean;
}

export interface WorkspaceTree {
  /** Every folder, parents first: `components`, `examples`, `customers/acme`. */
  folders: string[];
  files: WorkspaceFile[];
}

export interface WorkspaceVersion {
  sha: string;
  /** ISO-like, from `git log --date=iso`: `2026-09-27 13:18:00 +0200`. */
  date: string;
  subject: string;
}

export interface WorkspaceWriteResult {
  path: string;
  mtime: number;
  size: number;
}

/** One SSE message: `add` / `change` carry the new mtime. */
export type { WorkspaceEvent } from "../state/workspace-events"; // DG-219

export type SessionCapabilityName =
  | "workspace.read"
  | "workspace.write"
  | "catalog.read"
  | "catalog.documentation.write"
  | "mcp.connect"
  | "role.manage";

export interface SessionCapability {
  allowed: boolean;
  reason: string;
}

/** GET /api/session from the local dev server, versioned by schema/session.v1.schema.json. */
export interface LocalSession {
  version: 1;
  mode: "local" | "managed";
  subject: { id: string; displayName: string } | null;
  deploymentRole: "viewer" | "author" | "publisher" | "admin" | null;
  /** False in local mode: no per-user authorization or organization identity is in force. */
  userAuthorizationEnforced: boolean;
  capabilities: Record<SessionCapabilityName, SessionCapability>;
}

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

/** Either session model, discriminated by `version`. */
export type AtlasSession = LocalSession | ManagedSession;

const SESSION_CAPABILITIES: SessionCapabilityName[] = [
  "workspace.read",
  "workspace.write",
  "catalog.read",
  "catalog.documentation.write",
  "mcp.connect",
  "role.manage",
];

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

const ROLES = ["viewer", "author", "publisher", "admin"];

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

/** Strictly validate a version 1 (local dev server) body; see schema/session.v1.schema.json. */
function parseLocalSession(value: Record<string, unknown>): LocalSession {
  const invalid = sessionInvalid;
  if (
    !exactKeys(value, [
      "version",
      "mode",
      "subject",
      "deploymentRole",
      "userAuthorizationEnforced",
      "capabilities",
    ]) ||
    value.version !== 1
  )
    throw invalid();
  if (value.mode !== "local" && value.mode !== "managed") throw invalid();
  if (typeof value.userAuthorizationEnforced !== "boolean") throw invalid();
  if (
    value.deploymentRole !== null &&
    (typeof value.deploymentRole !== "string" ||
      !ROLES.includes(value.deploymentRole))
  ) {
    throw invalid();
  }
  if (
    value.subject !== null &&
    (!record(value.subject) ||
      !exactKeys(value.subject, ["id", "displayName"]) ||
      typeof value.subject.id !== "string" ||
      !value.subject.id ||
      typeof value.subject.displayName !== "string" ||
      !value.subject.displayName)
  ) {
    throw invalid();
  }
  if (
    value.mode === "local" &&
    (value.subject !== null ||
      value.deploymentRole !== null ||
      value.userAuthorizationEnforced)
  ) {
    throw invalid();
  }
  if (
    value.mode === "managed" &&
    (value.subject === null ||
      value.deploymentRole === null ||
      !value.userAuthorizationEnforced)
  ) {
    throw invalid();
  }
  if (
    !record(value.capabilities) ||
    !exactKeys(value.capabilities, SESSION_CAPABILITIES)
  )
    throw invalid();
  for (const name of SESSION_CAPABILITIES) {
    const capability = value.capabilities[name];
    if (
      !record(capability) ||
      !exactKeys(capability, ["allowed", "reason"]) ||
      typeof capability.allowed !== "boolean" ||
      typeof capability.reason !== "string" ||
      !capability.reason
    ) {
      throw invalid();
    }
  }
  return value as unknown as LocalSession;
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
 * Strictly validate a GET /api/session body. The local dev server answers version 1
 * (schema/session.v1.schema.json); the managed server answers version 2
 * (`components.schemas.Session` in schema/managed-api.v1.json). Any deviation throws;
 * callers must then show an honest "could not be loaded" state, never a guessed or
 * signed-in user.
 */
export function parseSession(value: unknown): AtlasSession {
  if (!record(value)) throw sessionInvalid();
  if (value.version === 1) return parseLocalSession(value);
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

/** Why a write was refused with 409. */
export type WorkspaceConflictCode = "exists" | "changed" | "missing";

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

async function json<T>(request: Promise<Response>): Promise<T> {
  return (await (await check(await request)).json()) as T;
}

function query(
  params: Record<string, string | number | boolean | null | undefined>,
): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === null || value === undefined || value === false) continue;
    search.set(key, value === true ? "1" : String(value));
  }
  return search.toString();
}

function post<T>(route: string, body: object): Promise<T> {
  return json<T>(
    fetch(`${BASE}/${route}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  );
}

/** `GET /tree` */
export function getTree(): Promise<WorkspaceTree> {
  return json<WorkspaceTree>(fetch(`${BASE}/tree`, { cache: "no-store" }));
}

/** The URL a file is served at (a thumbnail's `src`). */
export function fileUrl(path: string): string {
  return `${BASE}/file?${query({ path })}`;
}

/** `examples/a.yaml` → `examples/a.thumb.png` (`server/workspace-fs.mjs` `thumbPathOf`). */
export function thumbPathOf(path: string): string {
  return path.replace(/\.ya?ml$/i, ".thumb.png");
}

/** `GET /file`: the text and the mtime it was read at. */
export async function readFile(
  path: string,
): Promise<{ text: string; mtime: number }> {
  const response = await check(
    await fetch(fileUrl(path), { cache: "no-store" }),
  );
  const stamp = response.headers.get("X-Workspace-Mtime");
  const mtime = stamp === null ? NaN : Number(stamp);
  const type = response.headers.get("Content-Type")?.split(";", 1)[0]?.trim();
  if (
    !Number.isFinite(mtime) ||
    mtime <= 0 ||
    !["text/yaml", "application/yaml", "text/plain"].includes(type ?? "")
  ) {
    throw new WorkspaceApiError(
      503,
      "The workspace service is unavailable. Open this diagram in the running local app.",
      "workspace-unavailable",
    );
  }
  return { text: await response.text(), mtime };
}

export interface WriteOptions {
  /** Replace whatever is on disk. */
  overwrite?: boolean;
  /** Replace the file only if its mtime is still this one (else 409 `changed`). */
  base?: number | null;
  /** A new file only: any existing file is a 409 `exists`, even one with the same text. */
  create?: boolean;
}

/**
 * `PUT /file`. Without options an existing file is left alone (409 `exists`) unless it
 * already holds exactly `text`.
 */
export function writeFile(
  path: string,
  text: string,
  options: WriteOptions = {},
): Promise<WorkspaceWriteResult> {
  const { overwrite, base, create } = options;
  return json<WorkspaceWriteResult>(
    fetch(`${BASE}/file?${query({ path, overwrite, base, create })}`, {
      method: "PUT",
      headers: { "Content-Type": "text/yaml; charset=utf-8" },
      body: text,
    }),
  );
}

/**
 * Write `text` (or `text(n)`, the attempt number starting at 1 — a copy whose own text carries
 * its attempt's number, e.g. a title suffix, needs it baked in before the write, not just into
 * the file name) to a new file `<folder>/<name>.yaml`, adding `-2`, `-3`, … while the name is
 * taken (`create`: never an overwrite, never an existing file). Returns the path.
 */
export async function createUniqueFile(
  folder: string,
  name: string,
  text: string | ((n: number) => string),
): Promise<string> {
  const stem = name.replace(/\.ya?ml$/i, "");
  for (let n = 1; n < 100; n += 1) {
    const file = `${n === 1 ? stem : `${stem}-${n}`}.yaml`;
    const path = folder === "" ? file : `${folder}/${file}`;
    const attemptText = typeof text === "function" ? text(n) : text;
    try {
      await writeFile(path, attemptText, { create: true });
      return path;
    } catch (error) {
      if (!(error instanceof WorkspaceApiError && error.code === "exists"))
        throw error;
    }
  }
  throw new WorkspaceApiError(409, `No free name for ${stem}.yaml.`, "exists");
}

/** `POST /mkdir` */
export function makeFolder(path: string): Promise<{ path: string }> {
  return post("mkdir", { path });
}

/** `POST /move`: a diagram (with its thumbnail) or a folder. */
export function moveEntry(
  from: string,
  to: string,
  options: { overwrite?: boolean } = {},
): Promise<{ from: string; to: string }> {
  return post("move", { from, to, overwrite: options.overwrite === true });
}

/** `POST /trash`: moves to `_trash/<timestamp>-<name>`; nothing is deleted. */
export function trashEntry(
  path: string,
): Promise<{ path: string; trashedTo: string }> {
  return post("trash", { path });
}

/** `POST /thumb`: `<name>.thumb.png` beside the diagram; `png` is a base64 data URL. */
export function writeThumb(
  path: string,
  png: string,
): Promise<{ path: string; size: number }> {
  return post("thumb", { path, png });
}

/** `GET /versions`: newest first, at most 30, `[]` outside Git. */
export async function getVersions(path: string): Promise<WorkspaceVersion[]> {
  const body = await json<{ versions: WorkspaceVersion[] }>(
    fetch(`${BASE}/versions?${query({ path })}`, { cache: "no-store" }),
  );
  return body.versions;
}

/** `GET /version`: the file's text at a commit. */
export async function readVersion(path: string, sha: string): Promise<string> {
  const response = await check(
    await fetch(`${BASE}/version?${query({ path, sha })}`, {
      cache: "no-store",
    }),
  );
  return response.text();
}

/** References consume the last release, or a visibly flagged draft when never published. */
export async function readReference(
  path: string,
): Promise<{ text: string; mtime: number }> {
  return json(fetch(`${BASE}/reference?${query({ path })}`));
}
