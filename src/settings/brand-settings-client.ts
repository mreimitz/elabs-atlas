/**
 * DG-610: the client of Settings → Administration → Public, the workspace's two brand settings
 * (`/api/v1/admin/brand-settings`, `schema/managed-api.v1.json`: BrandSettings,
 * BrandSettingsRequest). Anyone but an administrator gets 404.
 *
 * - `read()`: both values and the response's `ETag`. Who saved them and when is not read:
 *   the page shows neither.
 * - `save(values, etag)`: a PUT of exactly both booleans with that `ETag` as `If-Match`; a
 *   stale one is refused 412 `precondition-failed`.
 *
 * Writes carry the CSRF token (fetched once, refreshed once on `csrf-invalid`); the browser
 * adds the exact `Origin`. The `{error, code, requestId}` envelope becomes a `ManagedApiError`.
 */
import { ManagedApiError } from "../managed/client";
import {
  parseCsrfToken,
  parseErrorBody,
  parseResponseEtag,
} from "../managed/guards";

const ROOT = "/api/v1/admin/brand-settings";

/** BrandSettingsRequest. */
export interface BrandSettingsValues {
  readonly offBrandPublic: boolean;
  readonly folderSystemsPublic: boolean;
}

export interface BrandSettingsRead {
  readonly settings: BrandSettingsValues;
  /** The `If-Match` of the next save. */
  readonly etag: string;
}

/** The seam the tab calls. */
export interface BrandSettingsClient {
  read(signal?: AbortSignal): Promise<BrandSettingsRead>;
  save(values: BrandSettingsValues, etag: string): Promise<BrandSettingsRead>;
}

function invalid(): never {
  throw new ManagedApiError(
    502,
    "invalid-response",
    "Atlas returned an unexpected Public settings response.",
  );
}

export function parseBrandSettings(value: unknown): BrandSettingsValues {
  const raw = value as Partial<BrandSettingsValues> | null;
  if (
    typeof raw?.offBrandPublic !== "boolean" ||
    typeof raw.folderSystemsPublic !== "boolean"
  )
    return invalid();
  return {
    offBrandPublic: raw.offBrandPublic,
    folderSystemsPublic: raw.folderSystemsPublic,
  };
}

export function createBrandSettingsClient(
  fetcher: typeof fetch = (...args) => fetch(...args),
): BrandSettingsClient {
  let csrf: string | null = null;

  async function send(
    path: string,
    init?: RequestInit,
  ): Promise<{ body: unknown; etag: string | null }> {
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
    return { body, etag: parseResponseEtag(response.headers.get("ETag")) };
  }

  const settingsOf = ({
    body,
    etag,
  }: {
    body: unknown;
    etag: string | null;
  }): BrandSettingsRead => ({
    settings: parseBrandSettings(body),
    etag: etag ?? invalid(),
  });

  return {
    read: async (signal) => settingsOf(await send(ROOT, { signal })),
    async save({ offBrandPublic, folderSystemsPublic }, etag) {
      const attempt = async () => {
        csrf ??= parseCsrfToken((await send("/api/auth/csrf")).body);
        return send(ROOT, {
          method: "PUT",
          headers: {
            Accept: "application/json",
            "Content-Type": "application/json",
            "If-Match": etag,
            "X-CSRF-Token": csrf,
          },
          body: JSON.stringify({ offBrandPublic, folderSystemsPublic }),
        });
      };
      try {
        return settingsOf(await attempt());
      } catch (error) {
        if (error instanceof ManagedApiError && error.code === "csrf-invalid") {
          csrf = null;
          return settingsOf(await attempt());
        }
        throw error;
      }
    },
  };
}

let shared: BrandSettingsClient | null = null;
/** The browser's client, made on first use. */
export function brandSettingsClient(): BrandSettingsClient {
  return (shared ??= createBrandSettingsClient());
}
