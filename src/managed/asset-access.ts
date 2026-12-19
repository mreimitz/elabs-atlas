/**
 * DG-301: sharing one diagram or document on its own, the browser's single seam to the server.
 *
 * Every request, response shape and the "not available to you" marking the UI relies on for
 * single-asset sharing lives in this file, so the server's final contract changes one place.
 *
 * ASSUMED SERVER SHAPES (written before the server part landed; adjust here at merge):
 *
 * 1. `GET /api/v1/documents/{id}/access` → 200 `GrantPage` (`{items: Grant[], nextCursor: null}`),
 *    the asset's OWN grants (never its folder's), with the asset access ETag in `ETag`. It mirrors
 *    `GET /folders/{id}/grants`. A caller who may not share the asset gets 403 or 404; an asset
 *    in Public or Catalog, or a private copy, is refused (any 4xx): the dialog then stays the
 *    read-only folder view.
 * 2. `PUT /api/v1/documents/{id}/access` with `If-Match` and body `{grants: GrantInput[]}` →
 *    200 `GrantPage` with the new ETag. No `accessMode` and no `owners`: an asset has no
 *    Restricted toggle, and its owner is the document's owner.
 * 3. `POST /api/v1/documents/{id}/access/unreadable-parts` with `{principals: PrincipalRef[]}`
 *    → 200 `{parts: [{id, kind, title, folderId}]}`: the parts of the diagram (components,
 *    catalog entries, embedded diagrams) at least one of those principals cannot read.
 *    Optional `canShare: false` on a part the caller may not share on (listed without a box).
 * 4. `POST /api/v1/documents/{id}/access/email` with `{recipients}` → `ShareEmailResult`, the
 *    folder sharing email's twin naming the asset (`POST /folders/{id}/grants/email`).
 * 5. `GET /api/v1/shared/documents?cursor&limit` → `{items, nextCursor}`: the single documents
 *    shared with the caller (not folded into a shared folder they can read), each the usual
 *    `Document` plus `sharedPlacement` (as `GET /api/v1/shared` sends for folders). A server
 *    without the route (404/405/501) lists none.
 * 6. `POST /api/v1/shared/items/{id}/move` with `kind: 'document'` (the DG-300 route).
 * 7. In a `RenderSnapshot`, a component or catalog part the reader cannot read arrives as
 *    `{reference, unavailable: true}` instead of its full entry (`isUnavailablePart`). The
 *    browser draws it as a placeholder labelled "Not available to you"
 *    (`unavailableComponentText`, `unavailableCatalogEntry`), in the editor, the published view
 *    and every export, because they all read the same snapshot.
 */
import {
  ManagedApiError,
  MANAGED_ERROR_MESSAGES,
  isAbort,
  type GrantInput,
} from "./client";
import {
  parseCsrfToken,
  parseDocument,
  parseErrorBody,
  parseEtag,
  parseResponseEtag,
  parseGrantPage,
  parseShareEmailResult,
  type FolderRole,
  type GeneralAccessValue,
  type Grant,
  type InheritedGrant,
  type ManagedDocument,
  type Page,
  type SharedPlacement,
  type ShareEmailResult,
} from "./guards";
import { catalogNameOf } from "../spec/dialect/ids";
import type { CatalogRefEntry } from "../spec/dialect/catalog-refs";
import { noteAuthRefusal } from "./session-end";

const V1 = "/api/v1";

/** The words single-asset sharing adds; every other word is the folder dialog's own. */
export const ASSET_ACCESS_LABELS = {
  /** A part the reader cannot read, wherever it is drawn. */
  unavailable: "Not available to you",
  shareTitle: (title: string) => `Share “${title}”`,
  description:
    "People listed here get access to this item only, not to the rest of its folder. People with access to the folder keep it. Changes apply when you press Done.",
  folderAccess: (name: string) => `Access through the folder “${name}”`,
  partsTitle: "Parts they cannot see",
  partsHint: (count: number) =>
    count === 1
      ? "This diagram uses a part the people you added cannot see. Without it, they see it as “Not available to you”. Share it too with the same role?"
      : `This diagram uses ${count} parts the people you added cannot see. Without them, they see each one as “Not available to you”. Share them too with the same role?`,
  sharePart: (title: string) => `Share “${title}” too`,
  partNotShareable: "Only its owners can share it.",
  partsDone: (count: number) =>
    count === 1 ? "1 part shared too" : `${count} parts shared too`,
  partsFailed: (titles: string) => `Could not share ${titles}.`,
  confirmShare: "Share",
} as const;

export const PART_KIND_LABELS: Record<string, string> = {
  component: "Component",
  "catalog-entry": "Catalog entry",
  diagram: "Diagram",
};

/** One grant as a save sends it. */
export type AssetGrantRow = Pick<Grant, "principal" | "role">;

/** A principal as the parts question and the email send it. */
export interface PrincipalRef {
  type: GrantInput["principal"]["type"];
  tenantId: string;
  objectId: string;
}

/** One part of a diagram that some of the chosen people cannot read (shape 3). */
export interface UnreadablePart {
  id: string;
  kind: string;
  title: string;
  folderId: string;
  /** False when the caller may not share it on; absent means they may try. */
  canShare?: boolean;
}

/** A single document shared with the caller, placed in their Shared with me (shape 5). */
export type SharedDocument = ManagedDocument & {
  sharedPlacement?: SharedPlacement;
};

/**
 * An item's own grants and their ETag. DG-506: a server that has them also says who reaches the
 * item through its folder and the folders above (`inherited`), and its General access.
 */
export interface AssetAccess {
  grants: Grant[];
  etag: string;
  inherited?: InheritedGrant[];
  generalAccess?: GeneralAccessValue;
}

export interface AssetAccessClient {
  getAccess(documentId: string, signal?: AbortSignal): Promise<AssetAccess>;
  setAccess(
    documentId: string,
    rows: readonly AssetGrantRow[],
    etag: string,
  ): Promise<AssetAccess>;
  unreadableParts(
    documentId: string,
    principals: readonly PrincipalRef[],
    signal?: AbortSignal,
  ): Promise<UnreadablePart[]>;
  sendShareEmail(
    documentId: string,
    recipients: readonly PrincipalRef[],
  ): Promise<ShareEmailResult>;
  listSharedDocuments(
    cursor?: string | null,
    signal?: AbortSignal,
  ): Promise<Page<SharedDocument>>;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function id(value: string): string {
  if (!UUID.test(value))
    throw new ManagedApiError(
      400,
      "invalid-request",
      MANAGED_ERROR_MESSAGES["invalid-request"] ?? "Invalid request.",
    );
  return value;
}

function invalid(): ManagedApiError {
  return new ManagedApiError(
    503,
    "invalid-response",
    MANAGED_ERROR_MESSAGES["invalid-response"],
  );
}

function principalBody(principal: PrincipalRef): PrincipalRef {
  return {
    type: principal.type,
    tenantId: id(principal.tenantId),
    objectId: id(principal.objectId),
  };
}

function parseParts(value: unknown): UnreadablePart[] {
  const parts = (value as { parts?: unknown } | null)?.parts;
  if (!Array.isArray(parts) || parts.length > 1000) throw invalid();
  return parts.map((part: unknown) => {
    const p = part as Record<string, unknown> | null;
    if (
      !p ||
      typeof p.id !== "string" ||
      !UUID.test(p.id) ||
      typeof p.kind !== "string" ||
      typeof p.title !== "string" ||
      typeof p.folderId !== "string"
    )
      throw invalid();
    return {
      id: p.id,
      kind: p.kind,
      title: p.title,
      folderId: p.folderId,
      ...(p.canShare === false ? { canShare: false } : {}),
    };
  });
}

function parseSharedDocumentPage(value: unknown): Page<SharedDocument> {
  const v = value as { items?: unknown; nextCursor?: unknown } | null;
  if (!v || !Array.isArray(v.items)) throw invalid();
  const items = v.items.map((item: unknown, index: number) => {
    if (!item || typeof item !== "object") throw invalid();
    return parseDocument(item, `SharedDocument[${index}]`);
  });
  const next = v.nextCursor;
  if (next !== null && typeof next !== "string") throw invalid();
  return { items, nextCursor: next };
}

/** The asset access client over `fetcher` (its own CSRF token, the managed error shape). */
export function createAssetAccessClient(
  fetcher: typeof fetch = (...args) => globalThis.fetch(...args),
): AssetAccessClient {
  let csrf: Promise<string> | null = null;

  async function send(path: string, init: RequestInit = {}) {
    let response: Response;
    try {
      response = await fetcher(path, {
        ...init,
        cache: "no-store",
        credentials: "same-origin",
        headers: { Accept: "application/json", ...(init.headers ?? {}) },
      });
    } catch (error) {
      if (isAbort(error)) throw error;
      throw new ManagedApiError(0, "network", MANAGED_ERROR_MESSAGES.network);
    }
    if (response.ok) return response;
    const body = parseErrorBody(await response.json().catch(() => null));
    const error = new ManagedApiError(
      response.status,
      body?.code ??
        (response.status === 401
          ? "authentication-required"
          : "service-unavailable"),
      body?.error ?? response.statusText,
      body?.requestId ?? null,
    );
    noteAuthRefusal(error.status, error.code);
    throw error;
  }

  async function json<T>(response: Response, parse: (v: unknown) => T) {
    let body: unknown;
    try {
      body = await response.json();
    } catch {
      throw invalid();
    }
    try {
      return parse(body);
    } catch (error) {
      if (error instanceof ManagedApiError) throw error;
      throw invalid();
    }
  }

  function token(): Promise<string> {
    csrf ??= send("/api/auth/csrf")
      .then((response) => json(response, parseCsrfToken))
      .catch((error: unknown) => {
        csrf = null;
        throw error;
      });
    return csrf;
  }

  async function command(
    method: "POST" | "PUT",
    path: string,
    body: unknown,
    etag?: string,
    signal?: AbortSignal,
  ): Promise<Response> {
    const attempt = async () => {
      const headers: Record<string, string> = {
        "X-CSRF-Token": await token(),
        "Content-Type": "application/json",
      };
      if (etag !== undefined) {
        if (!parseEtag(etag))
          throw new ManagedApiError(
            428,
            "precondition-required",
            MANAGED_ERROR_MESSAGES["precondition-required"],
          );
        headers["If-Match"] = etag;
      }
      return send(path, {
        method,
        headers,
        body: JSON.stringify(body),
        signal,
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

  async function tagged(response: Response) {
    const etag = parseResponseEtag(response.headers.get("ETag"));
    if (!etag) throw invalid();
    const page = await json(response, parseGrantPage);
    const access: AssetAccess = { grants: page.items, etag };
    if (page.inherited) access.inherited = page.inherited;
    if (page.generalAccess) access.generalAccess = page.generalAccess;
    return access;
  }

  return {
    getAccess: async (documentId, signal) =>
      tagged(
        await send(`${V1}/documents/${id(documentId)}/access`, { signal }),
      ),
    setAccess: async (documentId, rows, etag) =>
      tagged(
        await command(
          "PUT",
          `${V1}/documents/${id(documentId)}/access`,
          { grants: assetGrantsBody(rows) },
          etag,
        ),
      ),
    unreadableParts: async (documentId, principals, signal) =>
      json(
        await command(
          "POST",
          `${V1}/documents/${id(documentId)}/access/unreadable-parts`,
          { principals: principals.map(principalBody) },
          undefined,
          signal,
        ),
        parseParts,
      ),
    sendShareEmail: async (documentId, recipients) =>
      json(
        await command(
          "POST",
          `${V1}/documents/${id(documentId)}/access/email`,
          { recipients: recipients.map(principalBody) },
        ),
        parseShareEmailResult,
      ),
    listSharedDocuments: async (cursor, signal) => {
      const search = new URLSearchParams({ limit: "100" });
      if (cursor) search.set("cursor", cursor);
      try {
        return await json(
          await send(`${V1}/shared/documents?${search}`, { signal }),
          parseSharedDocumentPage,
        );
      } catch (error) {
        // A server before DG-301 has no single shared documents: it lists none.
        if (
          error instanceof ManagedApiError &&
          [404, 405, 501].includes(error.status)
        )
          return { items: [], nextCursor: null };
        throw error;
      }
    },
  };
}

/** The `PUT` body's grants: exactly the contract's keys. */
export function assetGrantsBody(
  rows: readonly AssetGrantRow[],
): { principal: PrincipalRef; role: FolderRole }[] {
  return rows.map((row) => ({
    principal: {
      type: row.principal.type,
      tenantId: row.principal.tenantId,
      objectId: row.principal.objectId,
    },
    role: row.role,
  }));
}

let current: AssetAccessClient | null = null;
/** The one asset access client the UI uses. */
export function assetAccessClient(): AssetAccessClient {
  current ??= createAssetAccessClient();
  return current;
}
/** Test seam: swap the client (`null`: the default again). */
export function configureAssetAccess(next: AssetAccessClient | null): void {
  current = next;
}

// ---------------------------------------------------------------------------------------------
// Where single-asset sharing is offered (planner's calls 2026-11-01).

/**
 * Whether a document may carry grants of its own, as far as the browser can tell: an ordinary
 * (not private-copy) document in a Personal or team folder, never in Public or Catalog. The
 * server still decides who may share it.
 */
export function assetSharingOffered({
  visibility,
  inPublic,
  inCatalog,
}: {
  visibility: ManagedDocument["visibility"];
  inPublic: boolean;
  inCatalog: boolean;
}): boolean {
  return visibility !== "private" && !inPublic && !inCatalog;
}

/** Whether a refused asset access read means "not shareable here" (the read-only view). */
export function assetAccessRefused(error: unknown): boolean {
  return (
    error instanceof ManagedApiError &&
    error.status >= 400 &&
    error.status < 500 &&
    error.status !== 401
  );
}

/** The principals a save adds (not on the saved list before), for the parts question and email. */
export function addedPrincipals(
  before: readonly AssetGrantRow[],
  after: readonly AssetGrantRow[],
): AssetGrantRow[] {
  const key = (row: AssetGrantRow) =>
    `${row.principal.type}:${row.principal.objectId}`;
  const had = new Set(before.map(key));
  return after.filter((row) => !had.has(key(row)));
}

/**
 * Share each chosen part with `added` at the role each has on the diagram: read its grants, add
 * the missing ones (a person already listed keeps the higher of the two roles), write them. Each
 * part stands alone: the titles of those that failed come back; the diagram is already shared.
 */
export async function sharePartsToo(
  client: Pick<AssetAccessClient, "getAccess" | "setAccess">,
  parts: readonly UnreadablePart[],
  added: readonly AssetGrantRow[],
): Promise<{ shared: number; failed: string[] }> {
  const rank: Record<FolderRole, number> = {
    reader: 0,
    contributor: 1,
    "folder-owner": 2,
  };
  const key = (row: AssetGrantRow) =>
    `${row.principal.type}:${row.principal.objectId}`;
  let shared = 0;
  const failed: string[] = [];
  for (const part of parts) {
    try {
      const { grants, etag } = await client.getAccess(part.id);
      const rows = new Map<string, AssetGrantRow>(
        grants.map((grant) => [key(grant), grant]),
      );
      for (const row of added) {
        const existing = rows.get(key(row));
        if (!existing || rank[existing.role] < rank[row.role])
          rows.set(key(row), row);
      }
      await client.setAccess(part.id, [...rows.values()], etag);
      shared += 1;
    } catch {
      failed.push(part.title);
    }
  }
  return { shared, failed };
}

// ---------------------------------------------------------------------------------------------
// Parts the reader cannot read (shape 7).

/** Whether a snapshot component or catalog item is the server's "unavailable" mark. */
export function isUnavailablePart(
  value: unknown,
): value is { reference: string; unavailable: true } {
  if (!value || typeof value !== "object") return false;
  const v = value as Record<string, unknown>;
  return v.unavailable === true && typeof v.reference === "string";
}

/**
 * The component text drawn for a part the reader cannot read: one node labelled "Not available
 * to you", so the diagram opens and the part keeps its place, ports aside. It names nothing of
 * the part itself.
 */
export function unavailableComponentText(): string {
  const label = ASSET_ACCESS_LABELS.unavailable;
  return [
    'diagram: "1"',
    `title: ${label}`,
    "component:",
    "  icon: lucide/lock",
    `  description: ${label}`,
    "nodes:",
    "  - id: unavailable",
    "    icon: lucide/lock",
    `    title: ${label}`,
    "",
  ].join("\n");
}

/** The catalog entry drawn for a catalog part the reader cannot read. */
export function unavailableCatalogEntry(
  reference: string,
): CatalogRefEntry | null {
  const name = catalogNameOf(reference);
  if (!name) return null;
  return {
    name,
    vendor: "atlas",
    label: ASSET_ACCESS_LABELS.unavailable,
    icon: "lucide/lock",
    description: ASSET_ACCESS_LABELS.unavailable,
  };
}
