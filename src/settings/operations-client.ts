/** Local Docker administration. Credentials live only in requests, never browser storage. */
import { ManagedApiError } from "../managed/client";
import { parseCsrfToken, parseErrorBody } from "../managed/guards";

export interface OperationsStatus {
  updates: {
    repository: string;
    tokenConfigured: boolean;
    automaticChecks: true;
    currentVersion: string;
    availableVersion: string | null;
    releaseUrl: string | null;
    checkedAt: string | null;
    state: "idle" | "checking" | "installing" | "succeeded" | "failed";
    stage: string | null;
    error: string | null;
  };
  backup: {
    repository: string;
    branch: string;
    tokenConfigured: boolean;
    enabled: boolean;
    lastRunAt: string | null;
    lastCommit: string | null;
    state: "idle" | "running" | "succeeded" | "failed";
    error: string | null;
  };
}
export interface UpdatesConfig {
  repository: string;
  token?: string;
}
export interface BackupConfig extends UpdatesConfig {
  branch: string;
  enabled: boolean;
}
const ROOT = "/api/v1/local-operations";
function invalid(): never {
  throw new ManagedApiError(
    502,
    "invalid-response",
    "Atlas returned an unexpected operations response.",
  );
}
function object(value: unknown, keys: string[]): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value))
    return invalid();
  const record = value as Record<string, unknown>;
  if (
    Object.keys(record).length !== keys.length ||
    keys.some((key) => !(key in record))
  )
    return invalid();
  return record;
}
function nullableString(value: unknown) {
  return value === null || typeof value === "string";
}
/** Reject partial status, unknown fields (including accidentally returned secrets), and unsafe links. */
export function parseOperationsStatus(value: unknown): OperationsStatus {
  const root = object(value, ["updates", "backup"]);
  const u = object(root.updates, [
    "repository",
    "tokenConfigured",
    "automaticChecks",
    "currentVersion",
    "availableVersion",
    "releaseUrl",
    "checkedAt",
    "state",
    "stage",
    "error",
  ]);
  const b = object(root.backup, [
    "repository",
    "branch",
    "tokenConfigured",
    "enabled",
    "lastRunAt",
    "lastCommit",
    "state",
    "error",
  ]);
  if (
    typeof u.repository !== "string" ||
    typeof u.currentVersion !== "string" ||
    typeof u.tokenConfigured !== "boolean" ||
    u.automaticChecks !== true ||
    !["idle", "checking", "installing", "succeeded", "failed"].includes(
      String(u.state),
    ) ||
    ![u.availableVersion, u.releaseUrl, u.checkedAt, u.stage, u.error].every(
      nullableString,
    )
  )
    return invalid();
  if (u.releaseUrl !== null) {
    try {
      const url = new URL(String(u.releaseUrl));
      if (
        url.protocol !== "https:" ||
        url.hostname !== "github.com" ||
        url.username ||
        url.password ||
        url.port
      )
        return invalid();
    } catch {
      return invalid();
    }
  }
  if (
    typeof b.repository !== "string" ||
    typeof b.branch !== "string" ||
    typeof b.tokenConfigured !== "boolean" ||
    typeof b.enabled !== "boolean" ||
    !["idle", "running", "succeeded", "failed"].includes(String(b.state)) ||
    ![b.lastRunAt, b.lastCommit, b.error].every(nullableString)
  )
    return invalid();
  return value as OperationsStatus;
}
/**
 * Whether this deployment offers Updates and GitHub backup, read from the status read's outcome:
 * answered, or failed in any way but the route's own 404 (the feature exists and failed), is
 * "offered"; the 404 `not-found` the server gives where no operations service exists is
 * "absent"; nothing yet is "unknown".
 */
export type OperationsAvailability = "unknown" | "offered" | "absent";
export function operationsAvailability(read: {
  status: "idle" | "loading" | "ready" | "error";
  errorStatus: number | null;
}): OperationsAvailability {
  if (read.status === "ready") return "offered";
  if (read.status === "error")
    return read.errorStatus === 404 ? "absent" : "offered";
  return "unknown";
}
export function repositoryValid(value: string): boolean {
  return (
    /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/[A-Za-z0-9_][A-Za-z0-9._-]{0,99}$/.test(
      value,
    ) && !value.endsWith(".git")
  );
}
export function createOperationsClient(
  fetcher: typeof fetch = (...args) => fetch(...args),
) {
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
    } catch {
      throw new ManagedApiError(
        0,
        "network",
        "Atlas could not reach the server.",
      );
    }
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
  async function command(
    path: string,
    method: "POST" | "PUT",
    body: unknown,
  ): Promise<OperationsStatus> {
    async function attempt() {
      csrf ??= parseCsrfToken(await send("/api/auth/csrf"));
      return parseOperationsStatus(
        await send(`${ROOT}${path}`, {
          method,
          headers: { "Content-Type": "application/json", "X-CSRF-Token": csrf },
          body: JSON.stringify(body),
        }),
      );
    }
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
    status: async (signal?: AbortSignal) =>
      parseOperationsStatus(await send(ROOT, { signal })),
    saveUpdates: (value: UpdatesConfig) => command("/updates", "PUT", value),
    checkUpdates: () => command("/updates/check", "POST", {}),
    install: (version: string) =>
      command("/updates/install", "POST", { version }),
    saveBackup: (value: BackupConfig) => command("/backup", "PUT", value),
    checkBackup: () => command("/backup/check", "POST", {}),
    runBackup: () => command("/backup/run", "POST", {}),
  };
}
export type OperationsClient = ReturnType<typeof createOperationsClient>;
export const operationsClient = createOperationsClient();
