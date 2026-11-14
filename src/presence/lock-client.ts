/**
 * DG-204 — the browser's side of a document's draft lock (`/api/v1/documents/{id}/lock`,
 * `server/managed/lock-services.mjs`). React free and store free: it sends the six calls,
 * checks what comes back, and keeps the session's CSRF token so a closing page can still
 * release (`releaseOnPageHide`: `sendBeacon` cannot send DELETE, so a keepalive `fetch`).
 *
 * Display names are user data: they are shown, never interpreted.
 */
import { parseCsrfToken } from "../managed/guards";

export interface LockPerson {
  id: string;
  displayName: string;
  markerColor: number | null;
}

export interface LockViewer extends LockPerson {
  seenAt: string;
}

export interface TakeoverRequest {
  requestedBy: LockPerson;
  requestedAt: string;
}

/** The lock as the caller sees it (`DocumentLock` in schema/managed-api.v1.json). */
export interface DocumentLock {
  documentId: string;
  holder: LockPerson | null;
  mine: boolean;
  expiresAt: string | null;
  takeoverRequest: TakeoverRequest | null;
  viewers: LockViewer[];
  heartbeatSeconds: number;
  expirySeconds: number;
}

/** A refused call: `code` is the contract's (`locked` names the holder in `message`). */
export class LockError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "LockError";
  }
}

export function isLocked(error: unknown): error is LockError {
  return (
    error instanceof Error &&
    error.name === "LockError" &&
    (error as LockError).code === "locked"
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function person(value: unknown): LockPerson | null {
  if (!isRecord(value)) return null;
  const { id, displayName, markerColor } = value;
  if (typeof id !== "string" || typeof displayName !== "string") return null;
  return {
    id,
    displayName,
    markerColor: typeof markerColor === "number" ? markerColor : null,
  };
}

/** Reads a lock answer; a body that is not one is `invalid-response`. */
export function parseLock(value: unknown): DocumentLock {
  if (!isRecord(value) || typeof value.documentId !== "string")
    throw new LockError(503, "invalid-response", "Unexpected lock answer.");
  const holder = value.holder === null ? null : person(value.holder);
  const request = isRecord(value.takeoverRequest)
    ? person(value.takeoverRequest.requestedBy)
    : null;
  const viewers = Array.isArray(value.viewers)
    ? value.viewers.flatMap((item): LockViewer[] => {
        const who = person(item);
        return who && isRecord(item) && typeof item.seenAt === "string"
          ? [{ ...who, seenAt: item.seenAt }]
          : [];
      })
    : [];
  return {
    documentId: value.documentId,
    holder,
    mine: value.mine === true && holder !== null,
    expiresAt: typeof value.expiresAt === "string" ? value.expiresAt : null,
    takeoverRequest:
      request && isRecord(value.takeoverRequest)
        ? {
            requestedBy: request,
            requestedAt: String(value.takeoverRequest.requestedAt ?? ""),
          }
        : null,
    viewers,
    heartbeatSeconds:
      typeof value.heartbeatSeconds === "number" ? value.heartbeatSeconds : 20,
    expirySeconds:
      typeof value.expirySeconds === "number" ? value.expirySeconds : 120,
  };
}

export interface LockClient {
  read(documentId: string): Promise<DocumentLock>;
  /** Acquire a free lock, or renew the caller's own (the heartbeat). */
  acquire(documentId: string): Promise<DocumentLock>;
  release(documentId: string): Promise<void>;
  requestTakeover(documentId: string): Promise<DocumentLock>;
  answer(
    documentId: string,
    requestedBy: string,
    handOver: boolean,
  ): Promise<DocumentLock>;
  /** Claim a free or expired lock, or confirm one handed over to the caller. */
  takeover(documentId: string): Promise<DocumentLock>;
  /** The page is closing: release without waiting for an answer. */
  releaseOnPageHide(documentId: string): void;
}

const path = (documentId: string, suffix = "") =>
  `/api/v1/documents/${encodeURIComponent(documentId)}/lock${suffix}`;

export function createLockClient(
  fetcher: typeof fetch = (...args) => globalThis.fetch(...args),
): LockClient {
  // Memory only. Kept so a closing page can send it without a round trip.
  let csrf: string | null = null;

  async function send(url: string, init: RequestInit): Promise<Response> {
    let response: Response;
    try {
      response = await fetcher(url, {
        ...init,
        cache: "no-store",
        credentials: "same-origin",
        headers: { Accept: "application/json", ...(init.headers ?? {}) },
      });
    } catch {
      throw new LockError(0, "network", "Atlas could not reach the server.");
    }
    if (response.ok) return response;
    let body: unknown = null;
    try {
      body = await response.json();
    } catch {
      // No body: the status alone speaks.
    }
    const code =
      isRecord(body) && typeof body.code === "string"
        ? body.code
        : response.status === 401
          ? "authentication-required"
          : "service-unavailable";
    const message =
      isRecord(body) && typeof body.error === "string"
        ? body.error
        : response.statusText;
    throw new LockError(response.status, code, message);
  }

  async function token(): Promise<string> {
    if (csrf !== null) return csrf;
    const response = await send("/api/auth/csrf", {});
    csrf = parseCsrfToken(await response.json());
    return csrf;
  }

  async function command(
    method: "POST" | "DELETE",
    url: string,
    body?: unknown,
  ): Promise<Response> {
    const attempt = async () =>
      send(url, {
        method,
        headers: {
          "X-CSRF-Token": await token(),
          ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
        },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      });
    try {
      return await attempt();
    } catch (error) {
      if (error instanceof LockError && error.code === "csrf-invalid") {
        csrf = null;
        return attempt();
      }
      throw error;
    }
  }

  const lockOf = async (response: Response) => parseLock(await response.json());

  return {
    read: async (documentId) => lockOf(await send(path(documentId), {})),
    acquire: async (documentId) =>
      lockOf(await command("POST", path(documentId))),
    release: async (documentId) => {
      await command("DELETE", path(documentId));
    },
    requestTakeover: async (documentId) =>
      lockOf(await command("POST", path(documentId, "/takeover-request"))),
    answer: async (documentId, requestedBy, handOver) =>
      lockOf(
        await command("POST", path(documentId, "/answer"), {
          requestedBy,
          handOver,
        }),
      ),
    takeover: async (documentId) =>
      lockOf(await command("POST", path(documentId, "/takeover"))),
    releaseOnPageHide(documentId) {
      // Without a token nothing was ever acquired from this page.
      if (csrf === null) return;
      void fetcher(path(documentId), {
        method: "DELETE",
        keepalive: true,
        credentials: "same-origin",
        headers: { "X-CSRF-Token": csrf },
      }).catch(() => undefined);
    },
  };
}

/**
 * A save the server refused with 409 `locked` (another person holds the draft): the editor
 * reports it here so the lock banner can name the holder. Kept in this module because it imports
 * only the pure guards module, so the editor can reach it without a cycle through the stores.
 */
type LockedSaveListener = (documentId: string, message: string) => void;
const lockedSaveListeners = new Set<LockedSaveListener>();

export function onLockedSave(listener: LockedSaveListener): () => void {
  lockedSaveListeners.add(listener);
  return () => {
    lockedSaveListeners.delete(listener);
  };
}

export function reportLockedSave(documentId: string, message: string): void {
  for (const listener of lockedSaveListeners) listener(documentId, message);
}
